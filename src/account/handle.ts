import { accountTransaction } from './transaction.ts'
import { keys } from '../core/keys.ts'
import type { Context } from '../http/context.ts'
import { perAccount } from './pending.ts'
import { hash } from '../core/crypto.ts'

type Resolver = Pick<Context, 'db' | 'oauth'>
const resolveOnce = perAccount<string>()
const fallback = 'AT Fire Sync'

// Wait only for local cache reads when warming a handle alongside Space I/O.
export async function startLookup({ db, oauth }: Resolver, did: string) {
  let local: Promise<[unknown, unknown]> | undefined
  const name = resolveOnce(db, did, async () => {
    const started = Date.now()
    const key = keys.display(did)
    local = Promise.all([db.get(key), db.get(keys.displayMiss(did))])
    const [cached, miss] = await local
    if (typeof cached === 'string') return cached
    if (miss) return fallback
    const cache = (slot: string, value: string | true, ttl: number) =>
      accountTransaction(db, did, async () => {
        if (started > ((await db.get(keys.deletedAt(hash(did)))) ?? -1))
          await db.set(slot, value, ttl)
      })
    try {
      const identity = await oauth.identityResolver.resolve(did, {
        signal: AbortSignal.timeout(3500),
      })
      if (identity.did === did && identity.handle && identity.handle !== 'handle.invalid') {
        const name = '@' + identity.handle
        await cache(key, name, 3600)
        return name
      }
    } catch {
      // Briefly suppress retries during provider outages.
    }
    await cache(keys.displayMiss(did), true, 30)
    return fallback
  }).catch(() => fallback)
  await local
  return { name }
}

export async function lookupHandle(context: Resolver, did: string) {
  return (await startLookup(context, did)).name
}

export async function displayName(context: Resolver, did: string) {
  // Let a slow resolution finish populating the cache after rendering.
  let timer: ReturnType<typeof setTimeout>
  const budget = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(fallback), 150)
  })
  try {
    return await Promise.race([lookupHandle(context, did), budget])
  } finally {
    clearTimeout(timer!)
  }
}

export async function syncUsername(context: Resolver, did: string) {
  const name = await displayName(context, did)
  return name.startsWith('@') ? name.slice(1) : did
}
