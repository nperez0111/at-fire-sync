import { inspectorCollection } from './collections.ts'

export const libraryPaths = ['/bookmarks', '/zen', '/history', '/passwords', '/devices'] as const

export const destinations = [
  '/connect',
  ...libraryPaths,
  '/settings',
  '/settings/account',
  '/settings/clients',
  '/settings/recovery',
  '/pair',
] as const

type CollectionPath = `/settings/collections/${string}`
type Destination = (typeof destinations)[number] | CollectionPath

// SyncStorage names are case-sensitive. Dot segments aren't safe URL targets.
export function collectionPath(value: unknown): value is CollectionPath {
  const prefix = '/settings/collections/'
  return (
    typeof value === 'string' &&
    value.startsWith(prefix) &&
    inspectorCollection(value.slice(prefix.length))
  )
}

// A key pasted anywhere in a handle may use only valid handle characters.
// The native input uses this same expression as its HTML pattern.
export const handleWithoutRecoveryKey = /^(?!.*\d{13}-(?:\w|-){86}).*$/

export function libraryPath(path: string) {
  return libraryPaths.some((route) => route === path) || collectionPath(path)
}

export function destination(value: unknown): Destination {
  if (collectionPath(value)) return value
  return destinations.find((path) => path === value) ?? '/connect'
}

export function signinTarget(params: URLSearchParams): Destination {
  if (
    params.get('service') === 'sync' ||
    params.get('context') === 'oauth_webchannel_v1' ||
    params.has('client_id')
  )
    return '/connect'
  const targets = params.getAll('returnTo')
  return targets.length === 1 ? destination(targets[0]) : '/settings'
}

export type SigninPage = {
  target: Destination
  picker?: string
  handle?: string
  closed?: boolean
  error?: 'handle' | 'provider' | 'denied' | 'unavailable' | 'expired' | 'closed'
}

// The internal API succeeds when it supplies a retry form. The rendered
// document still reports the sign-in failure to Firefox and intermediaries.
export function signinStatus(
  error: SigninPage['error'],
  response?: { status?: number; headers: Headers },
) {
  if (!error) return 200
  const status = {
    handle: 400,
    provider: 503,
    denied: 403,
    unavailable: 503,
    expired: 403,
    closed: 403,
  }[error]
  if (response) {
    response.status = status
    if (status === 503) response.headers.set('retry-after', '10')
  }
  return status
}

export type ConnectPage =
  | { unavailable: true; status: 503 }
  | { unavailable?: false; username: string; linked: boolean; reset: boolean; binding: string }
