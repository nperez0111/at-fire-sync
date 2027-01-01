import { AsyncLocalStorage } from 'node:async_hooks'
import type { Store } from '../core/store.ts'
import { secureFetch } from '../core/transport.ts'
import { network } from '../space/remote.ts'

export function restoreMetrics() {
  return {
    restore_lock_ms: 0,
    restore_fetches: 0,
    restore_fetch_rejected: 0,
    restore_fetch_non_2xx: 0,
    restore_fetch_max_ms: 0,
    restore_fetch_pending: 0,
    restore_fetch_timeout: false,
  }
}

export type RestoreMetrics = ReturnType<typeof restoreMetrics>
type Scope = {
  metrics: RestoreMetrics
  active: boolean
  pending: Set<() => void>
}
const current = new AsyncLocalStorage<Scope>()

export async function measureRestore<T>(metrics: RestoreMetrics, run: () => Promise<T>) {
  const scope = { metrics, active: true, pending: new Set<() => void>() }
  try {
    return await current.run(scope, run)
  } finally {
    // The remote deadline can win while the SDK is still refreshing a grant.
    // Cap open intervals here without cancelling or waiting for the refresh.
    scope.active = false
    for (const finish of scope.pending) finish()
  }
}

function interval(scope: Scope, record: (ms: number) => void) {
  const start = performance.now()
  const finish = () => {
    if (scope.pending.delete(finish)) record(Math.round(performance.now() - start))
  }
  scope.pending.add(finish)
  return finish
}

export function oauthLock<T>(db: Store, key: string, fn: () => T | PromiseLike<T>) {
  const scope = current.getStore()
  if (!scope?.active) return db.locked(key, fn)
  const finish = interval(scope, (ms) => (scope.metrics.restore_lock_ms += ms))
  return db
    .locked(key, () => {
      finish()
      return fn()
    })
    .finally(finish)
}

export const oauthFetch: typeof fetch = (input, init) => {
  const scope = current.getStore()
  return scope?.active ? measuredFetch(scope, input, init) : secureFetch(input, init)
}

async function measuredFetch(scope: Scope, ...[input, init]: Parameters<typeof fetch>) {
  const { metrics } = scope
  metrics.restore_fetches++
  metrics.restore_fetch_pending++
  const finish = interval(scope, (ms) => {
    metrics.restore_fetch_max_ms = Math.max(metrics.restore_fetch_max_ms, ms)
  })
  try {
    const response = await secureFetch(input, init)
    if (scope.active && !response.ok) metrics.restore_fetch_non_2xx++
    return response
  } catch (error) {
    if (scope.active) {
      metrics.restore_fetch_rejected++
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
      if (network(error) === 'timeout' || network(signal?.reason) === 'timeout')
        metrics.restore_fetch_timeout = true
    }
    throw error
  } finally {
    if (scope.active) metrics.restore_fetch_pending--
    finish()
  }
}
