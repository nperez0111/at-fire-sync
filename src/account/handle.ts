import { keys } from '../core/keys.ts'
import type { Context } from '../http/context.ts'
import { perAccount } from './pending.ts'
import { hash } from '../core/crypto.ts'

type Resolver = Pick<Context, 'db' | 'oauth'>
const resolveOnce = perAccount<string>()
const fallback = 'AT Fire Sync'

export function lookupHandle({ db, oauth }: Resolver, did: string) {
  return resolveOnce(db, did, async () => {
    const key = keys.display(did)
    const cached = db.get(key)
    if (cached) return cached
    if (db.get(keys.displayMiss(did))) return fallback
    const started = Date.now()
    const current = () => started > (db.get(keys.deletedAt(hash(did))) ?? -1)
    try {
      const identity = await oauth.identityResolver.resolve(did, {
        signal: AbortSignal.timeout(3500),
      })
      if (identity.did === did && identity.handle && identity.handle !== 'handle.invalid') {
        const name = '@' + identity.handle
        if (current()) db.set(key, name, 3600)
        return name
      }
    } catch {
      // Briefly suppress retries during provider outages.
    }
    if (current()) db.set(keys.displayMiss(did), true, 30)
    return fallback
  })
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
