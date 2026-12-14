import { hash } from '../core/crypto.ts'
import type { Store } from '../core/store.ts'
import type { Link } from './link.ts'

type Binding = { did: string; binding: string }
export type NativeGrant = Binding & { clientId?: string; scope: string; sessionId?: string }
export type DesktopGrant = Binding & { scheme?: 'bearer' | 'hawk'; key?: string }

// Persisted names predate Android support. IDs here are already hashed.
export const nativeKey = (id: string) => 'ios-refresh:' + id
export const desktopKey = (id: string) => 'session:' + id
export const grantKey = (id: string, mobile: boolean) => (mobile ? nativeKey(id) : desktopKey(id))
export const deviceId = (id: string) => hash(id).slice(0, 32)

export function linked(db: Store, grant?: Binding): Link | undefined {
  const link = grant && db.get('link:' + grant.did)
  return link && grant && hash(link.secret) === grant.binding ? link : undefined
}
