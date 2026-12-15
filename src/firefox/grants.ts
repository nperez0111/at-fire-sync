import { hash, random } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'
import type { Link } from './link.ts'

type Binding = { did: string; binding: string }
export type NativeGrant = Binding & { clientId: string; scope: string; sessionId: string }
export type DesktopGrant = Binding & { scheme?: 'bearer' | 'hawk'; key?: string }

export const grantKey = (id: string, mobile: boolean) =>
  mobile ? keys.mobileRefresh(id) : keys.session(id)
export const deviceId = (id: string) => hash(id).slice(0, 32)

export async function issueAccess(
  db: Store,
  id: string,
  scope: string,
  mobile: boolean,
  ttl = 3600,
) {
  const expires_in = Math.min(ttl, 3600)
  const access_token = random()
  const key = mobile ? keys.mobileAccess : keys.access
  await db.set(key(hash(access_token)), { id, scope: scope.split(' ') }, expires_in)
  return { access_token, token_type: 'bearer', expires_in, scope }
}

export async function linked(db: Store, grant?: Binding): Promise<Link | undefined> {
  const link = grant && (await db.get(keys.link(grant.did)))
  return link && grant && hash(link.secret) === grant.binding ? link : undefined
}
