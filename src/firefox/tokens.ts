import { check } from '../core/validation.ts'
import { hash, mac, random } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import { type Context } from '../http/context.ts'
import { type Store } from '../core/store.ts'
import { validKey, validSecret } from './identity.ts'
import type { Link } from './link.ts'

function numericId(did: string, kid: string) {
  return Buffer.from(hash(did + ':' + kid), 'base64url').readUInt32BE() || 1
}

export function issueForDevice(
  { db, origin }: Pick<Context, 'db' | 'origin'>,
  link: Link,
  grant: string,
) {
  check(link.origin === origin && typeof link.generation === 'string', 401)
  const { did, kid, secret } = link
  const uid = numericId(did, kid)
  const duration = 3600
  const id = Buffer.from(JSON.stringify([did, kid, now() + duration, random()])).toString(
    'base64url',
  )
  db.set('hawk-grant:' + hash(id), grant, duration)
  return {
    uid,
    id,
    key: mac(secret, `${origin}/${uid}/${id}`),
    duration,
    hashalg: 'sha256',
    api_endpoint: `${origin}/1.5/${uid}`,
    hashed_fxa_uid: hash(did),
  }
}

function parseClaims(id: string, uid: string) {
  check(typeof id === 'string' && id.length <= 4096 && /^[\w-]+$/.test(id), 401)
  const raw = Buffer.from(id, 'base64url')
  check(raw.toString('base64url') === id, 401)
  let claims
  try {
    claims = JSON.parse(raw.toString())
  } catch {
    check(false, 401)
  }
  check(Array.isArray(claims) && claims.length === 4, 401)
  const [did, kid, exp, nonce] = claims
  const time = now()
  check(
    typeof did === 'string' &&
      did.startsWith('did:') &&
      did.length <= 2048 &&
      !did.includes('\0') &&
      validKey(kid) &&
      validSecret(nonce) &&
      Number.isSafeInteger(exp) &&
      exp > time &&
      exp <= time + 3610 &&
      String(numericId(did, kid)) === uid,
    401,
  )
  return { did, kid }
}

export function credential(db: Store, origin: string, uid: string, id: string) {
  const { did, kid } = parseClaims(id, uid)
  const link = db.get('link:' + did)
  check(link?.origin === origin && link.kid === kid && validSecret(link.secret), 401)
  const key = db.get('hawk-grant:' + hash(id))
  const grant = key && db.get(key)
  check(grant?.did === did && grant.binding === hash(link.secret), 401)
  check(typeof link.generation === 'string', 401)
  return {
    did,
    kid,
    generation: link.generation,
    grant: key,
    key: mac(link.secret, `${origin}/${uid}/${id}`),
  }
}
