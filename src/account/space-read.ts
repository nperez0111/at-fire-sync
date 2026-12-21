import { keys } from '../core/keys.ts'
import { check } from '../core/validation.ts'
import type { RequestContext } from '../http/context.ts'
import type { Call } from '../space/remote.ts'
import { SpaceFailure } from '../space/personal.ts'
import { withSyncLock } from './transaction.ts'
import type { SummaryTrace } from '../space/summary-trace.ts'

// Restore may refresh OAuth credentials. Don't block Sync while it runs, and
// don't allow a late restore or lock acquisition to start a new Space read.
export async function readAccountSpace<T>(
  context: RequestContext,
  did: string,
  browser: string,
  expectedSecret: string | undefined,
  read: (call: Call) => Promise<T>,
  options?: { budgetMs?: number; queueMs?: number; trace: SummaryTrace },
) {
  const { db, res } = context
  const trace = options?.trace
  const budget = new AbortController()
  const timer = setTimeout(() => budget.abort(), options?.budgetMs ?? 6000)
  let queueTimer: ReturnType<typeof setTimeout> | undefined
  const signal = res.signal ? AbortSignal.any([budget.signal, res.signal]) : budget.signal
  const stopped = new Promise<undefined>((resolve) => {
    signal.addEventListener('abort', () => resolve(undefined), { once: true })
  })
  async function current() {
    if (trace) trace.stage = 'session'
    check((await db.get(keys.browser(browser))) === did, 403)
    const link = await db.get(keys.link(did))
    check(expectedSecret === undefined ? !link : link?.secret === expectedSecret, 403)
    if (await db.get(keys.resetPending(did))) throw new SpaceFailure(409, 'reset_in_progress')
    signal.throwIfAborted()
  }
  async function lookup() {
    await current()
    if (trace) trace.stage = 'restore'
    const call = await context.getRemote(context.oauth, did)
    signal.throwIfAborted()
    // A background refresh must not build up behind an active Firefox transfer.
    if (trace) trace.stage = 'lock'
    if (options?.queueMs) queueTimer = setTimeout(() => budget.abort(), options.queueMs)
    return withSyncLock(db, did, async () => {
      clearTimeout(queueTimer)
      signal.throwIfAborted()
      await current()
      const lock = db.lockSignal()
      const active = lock ? AbortSignal.any([signal, lock]) : signal
      const result = read((op, args, missing) => {
        active.throwIfAborted()
        if (trace) trace.calls++
        return call(op, args, missing, active)
      })
      const value = await Promise.race([result, stopped])
      active.throwIfAborted()
      await current()
      return value
    })
  }
  try {
    const value = await Promise.race([lookup(), stopped])
    check(value !== undefined && !signal.aborted, 503)
    return value
  } finally {
    if (trace && signal.aborted) trace.reason = 'timeout'
    clearTimeout(queueTimer)
    clearTimeout(timer)
    budget.abort()
  }
}
