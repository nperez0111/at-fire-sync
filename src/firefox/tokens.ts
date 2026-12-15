import * as v from 'valibot'
import { check, json, parse } from '../core/validation.ts'
import { hash, mac, random } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { now } from '../core/time.ts'
import { type Context } from '../http/context.ts'
import { type Store } from '../core/store.ts'
import { keyId, secret } from './identity.ts'
import type { Link } from './link.ts'
import { withGrant } from './registry.ts'

function numericId(did: string, kid: string) {
  return Buffer.from(hash(did + ':' + kid), 'base64url').readUInt32BE() || 1
}

export async function issueForDevice(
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
  await withGrant(
    db,
    grant,
    async (root) => {
      check(root.binding === hash(secret), 401)
      await db.set(keys.hawkGrant(hash(id)), grant, duration)
    },
    did,
  )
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

const tokenId = v.pipe(v.string(), v.maxLength(4096), v.regex(/^[\w-]+$/))
const claimsSchema = v.strictTuple([
  v.pipe(v.string(), v.startsWith('did:'), v.maxLength(2048), v.excludes('\0')),
  keyId,
  v.pipe(v.number(), v.safeInteger()),
  secret,
])

function parseClaims(id: string, uid: string) {
  check(v.is(tokenId, id), 401)
  const raw = Buffer.from(id, 'base64url')
  check(raw.toString('base64url') === id, 401)
  const [did, kid, exp] = parse(v.pipe(json, claimsSchema), raw.toString(), 401)
  const time = now()
  check(exp > time && exp <= time + 3610 && String(numericId(did, kid)) === uid, 401)
  return { did, kid }
}

export async function credential(db: Store, origin: string, uid: string, id: string) {
  const { did, kid } = parseClaims(id, uid)
  const link = await db.get(keys.link(did))
  check(link?.origin === origin && link.kid === kid && v.is(secret, link.secret), 401)
  const key = await db.get(keys.hawkGrant(hash(id)))
  const grant = key && (await db.get(key))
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
