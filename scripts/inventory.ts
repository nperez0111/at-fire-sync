import { hash } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import type { Store } from '../src/core/store.ts'
import { check, Failure } from '../src/core/validation.ts'
import type { Link } from '../src/firefox/link.ts'
import { ProviderFailure } from '../src/space/remote.ts'
import type { convert } from './convert-space.ts'

type Mode = Parameters<typeof convert>[3]

export async function inventory(
  db: Store,
  origin: string,
  mode: Mode | 'ready',
  only: string | undefined,
  visit: (link: Link, account: string, operation: Mode) => Promise<string>,
) {
  check(mode !== 'ready' || only === undefined)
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
  for (const did of resets) accounts.add(did)
  let matched = false
  let ok = true
  for (const did of accounts) {
    const account = hash(did).slice(0, 16)
    const selected = only === undefined || account === only
    if (selected) matched = true
    try {
      // Match journals even for unselected links. A replaced generation cannot
      // account for the previous generation's unfinished conversion.
      const link: Link | undefined = await db.get(keys.link(did))
      if (link?.did === did && typeof link.generation === 'string')
        journals.delete('convert3:' + hash(JSON.stringify([did, link.generation])))
      if (!selected) continue
      if (resets.has(did)) {
        console.error(account, 'blocked', 'reset-pending')
        ok = false
        continue
      }
      check(link?.did === did && link.origin === origin, 409)
      check(await db.get(keys.at(did)), 401)
      const result = await visit(link, account, mode === 'ready' ? 'check' : mode)
      console.log(account, result)
      if (mode === 'ready') check(result === 'current' || result === 'empty', 409)
      if (mode === 'check') check(result !== 'pending' && result !== 'pending-verification', 409)
    } catch (error) {
      // SDK errors can include identifiers or provider responses.
      console.error(
        account,
        'blocked',
        error instanceof ProviderFailure
          ? error.reason
          : error instanceof Failure
            ? error.status
            : 'grant-or-transport',
      )
      ok = false
    }
  }
  if (journals.size) {
    console.error('blocked', 'orphan-journals', journals.size)
    ok = false
  }
  if (mode === 'ready' && (await db.keys('convert3:', 'convert3;')).length) {
    console.error('blocked', 'cleanup-required')
    ok = false
  }
  return matched && ok
}
