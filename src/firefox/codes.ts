import { deviceLifetime, trackGrant } from './registry.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { type Store } from '../core/store.ts'
import { profile } from './identity.ts'

import { desktopKey } from './grants.ts'
type Authorization = { did: string; binding: string; challenge: string; jwe: string }

// Native login needs a WebChannel session even when only profile and oldsync were requested.
export function nativeCode(
  db: Store,
  authorization: Authorization & { scope: string; clientId?: string },
) {
  const code = random(),
    sessionToken = random()
  db.set('ios-code:' + hash(code), { ...authorization, sessionToken }, 120)
  return { code, sessionToken }
}

export function desktopCode(db: Store, { did, binding, challenge, jwe }: Authorization) {
  const token = random(),
    code = random()
  const keys = sessionKeys(token)
  const id = hash(keys.id)
  db.set(desktopKey(id), { did, binding, key: keys.key.toString('hex') }, deviceLifetime)
  trackGrant(db, did, id, false)
  db.set('code:' + hash(code), { id, challenge, jwe }, 120)
  db.set('uid:' + profile(did).uid, true)
  return { sessionToken: token, code }
}
