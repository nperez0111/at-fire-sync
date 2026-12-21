import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'

// An empty set closes registration completely. Only open mode uses null.
export type SignupPolicy = ReadonlySet<string> | null

export function signupPolicy(env: Record<string, string | undefined>): SignupPolicy {
  const mode = env.SIGNUPS ?? 'open'
  const allowed = new Set(env.SIGNUPS_ALLOW?.split(/[,\s]+/).filter(Boolean))
  if (mode === 'open' && !allowed.size) return null
  if (mode === 'open') throw new Error('SIGNUPS_ALLOW requires SIGNUPS=closed.')
  if (mode !== 'closed') throw new Error('SIGNUPS must be open or closed.')
  for (const did of allowed) {
    if (did.length > 2048 || !/^did:[a-z]+:[\w.:%-]*[\w.-]$/.test(did))
      throw new Error('SIGNUPS_ALLOW must contain only DIDs separated by commas or spaces.')
  }
  return allowed
}

export async function canSignIn(db: Store, policy: SignupPolicy, did: string) {
  if (policy === null || policy.has(did)) return true
  return !!((await db.get(keys.link(did))) || (await db.get(keys.member(did))))
}
