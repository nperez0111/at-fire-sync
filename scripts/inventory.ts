import * as v from 'valibot'
import { hash } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import type { Store } from '../src/core/store.ts'
import { check, Failure } from '../src/core/validation.ts'
import { base64url32, keyId } from '../src/firefox/identity.ts'
import type { Link } from '../src/firefox/link.ts'
import { scope } from '../src/space/personal.ts'
import { ProviderFailure } from '../src/space/remote.ts'
import type { convert } from './convert-space.ts'

type Mode = Parameters<typeof convert>[3]
const outcomes = {
  check: ['ready', 'current', 'verified'],
  ready: ['current'],
  apply: ['converted', 'verified', 'current'],
  cleanup: ['cleaned', 'current'],
  rollback: ['rolled-back', 'unchanged'],
}

// A single recovered owner is ready for cleanup only after durable verification.
// Fleet readiness still requires current linked Spaces and no journals.
export function recoverySucceeded(mode: Mode | 'ready', result: string) {
  if (mode === 'ready') return result === 'verified'
  return result !== 'current' && result !== 'unchanged' && outcomes[mode].includes(result)
}

// Only the local scope check may raise this, never a Space request denial.
export class MissingScope extends Error {}

export async function batchesClear(db: Store) {
  const count = (await db.liveKeys(['batch'])).length
  console.log('live-batches', count)
  return count === 0
}

function blocked(account: string, error: unknown) {
  // SDK errors can include identifiers or provider responses.
  console.error(
    account,
    'blocked',
    error instanceof MissingScope
      ? 'missing-scope'
      : error instanceof ProviderFailure
        ? error.reason
        : error instanceof Failure
          ? error.status
          : 'grant-or-transport',
  )
}

export async function inventory(
  db: Store,
  origin: string,
  mode: Mode | 'ready',
  only: string | undefined,
  visit: (link: Link, account: string, operation: Mode) => Promise<string>,
  deferred: string[] = [],
  probe?: (did: string) => Promise<unknown>,
) {
  check(mode !== 'ready' || only === undefined)
  const approvals = new Set(deferred)
  check(approvals.size === deferred.length && (!only || !approvals.size))
  check([...deferred, ...(only === undefined ? [] : [only])].every((id) => /^[\w-]{16}$/.test(id)))
  if (!(await batchesClear(db))) return false
  const journals = new Set(await db.keys('convert3:', 'convert3;'))
  const resets = new Set(
    (await db.liveKeys([keys.resetPending.kind])).map((key) =>
      key.slice(keys.resetPending.prefix.length),
    ),
  )
  const accounts = new Set(
    (await db.keys(keys.link.prefix, keys.link.end)).map((key) =>
      key.slice(keys.link.prefix.length),
    ),
  )
  console.log(
    'inventory-v1',
    mode,
    only ?? 'all',
    hash(JSON.stringify([origin, scope])),
    'links',
    accounts.size,
    'journals',
    journals.size,
    'resets',
    resets.size,
  )
  for (const did of resets) accounts.add(did)
  const seen = new Set<string>()
  const work: [Link, string][] = []
  let ok = true
  // Reconcile all journals and approvals before starting any Space writes.
  for (const did of accounts) {
    const account = hash(did).slice(0, 16)
    check(!seen.has(account), 409)
    seen.add(account)
    try {
      if (resets.has(did)) {
        console.error(account, 'blocked', 'reset-pending')
        ok = false
        continue
      }
      const link: Link | undefined = await db.get(keys.link(did))
      check(
        link?.did === did &&
          link.origin === origin &&
          v.is(base64url32, link.generation) &&
          v.is(keyId, link.kid),
        409,
      )
      const journal = journals.delete('convert3:' + hash(JSON.stringify([did, link.generation])))
      if (only !== undefined && account !== only) continue
      console.log(
        account,
        'binding',
        hash(JSON.stringify([did, link.generation, link.kid])),
        'journal',
        journal,
      )
      const grant = await db.get(keys.at(did))
      if (approvals.delete(account)) {
        check(!journal, 409)
        if (grant === undefined) {
          console.log(account, 'deferred', 'missing-grant')
          continue
        }
        check(grant && probe, 409)
        try {
          await probe(did)
        } catch (error) {
          if (!(error instanceof MissingScope)) throw error
          console.log(account, 'deferred', 'missing-scope')
          continue
        }
        // A fresh usable grant invalidates the operator's previous decision.
        console.error(account, 'blocked', 'stale-deferral')
        ok = false
      } else if (grant === undefined) {
        console.error(account, 'blocked', 'missing-grant')
        ok = false
      } else {
        check(grant, 409)
        work.push([link, account])
      }
    } catch (error) {
      blocked(account, error)
      ok = false
    }
  }
  if (approvals.size || (only !== undefined && !seen.has(only))) {
    console.error('blocked', 'unmatched-account')
    ok = false
  }
  if (journals.size) {
    console.error('blocked', 'orphan-journals', journals.size)
    ok = false
  }
  if (!ok && mode !== 'check' && mode !== 'ready') return false
  for (const [link, account] of work) {
    try {
      const result = await visit(link, account, mode === 'ready' ? 'check' : mode)
      check(
        outcomes[mode === 'ready' ? 'check' : mode].includes(result) ||
          result === 'pending' ||
          result === 'pending-verification',
        409,
      )
      console.log(account, result)
      if (!outcomes[mode].includes(result)) ok = false
    } catch (error) {
      blocked(account, error)
      ok = false
    }
  }
  if (mode === 'ready' && (await db.keys('convert3:', 'convert3;')).length) {
    console.error('blocked', 'cleanup-required')
    ok = false
  }
  return accounts.size > 0 && ok
}
