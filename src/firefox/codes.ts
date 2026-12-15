import { deviceLifetime, trackGrant } from './registry.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { type Store } from '../core/store.ts'
import { profile } from './identity.ts'

type Authorization = { did: string; binding: string; challenge: string; jwe: string }
type NativeAuthorization = Authorization & { scope: string; clientId: string }
export type NativeCode = NativeAuthorization & { sessionToken: string }

// Native login needs a WebChannel session even when only profile and oldsync were requested.
export async function nativeCode(db: Store, authorization: NativeAuthorization) {
  const code = random(),
    sessionToken = random()
  await db.set(keys.mobileCode(hash(code)), { ...authorization, sessionToken }, 120)
  return { code, sessionToken }
}

export async function desktopCode(db: Store, { did, binding, challenge, jwe }: Authorization) {
  const token = random(),
    code = random()
  const session = sessionKeys(token)
  const id = hash(session.id)
  await db.set(keys.session(id), { did, binding, key: session.key.toString('hex') }, deviceLifetime)
  await trackGrant(db, did, id, false)
  await db.set(keys.code(hash(code)), { id, challenge, jwe }, 120)
  await db.set(keys.uid(profile(did).uid), true)
  return { sessionToken: token, code }
}
