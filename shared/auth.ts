const destinations = [
  '/connect',
  '/bookmarks',
  '/settings',
  '/settings/clients',
  '/settings/recovery',
  '/pair',
] as const

export type Destination = (typeof destinations)[number]

// A key pasted anywhere in a handle may use only valid handle characters.
// The native input uses this same expression as its HTML pattern.
export const handleWithoutRecoveryKey = /^(?!.*\d{13}-(?:\w|-){86}).*$/

export function destination(value: unknown): Destination {
  return destinations.find((path) => path === value) ?? '/connect'
}

export type SigninPage = {
  target: Destination
  picker?: string
  handle?: string
  error?: 'handle' | 'provider' | 'denied' | 'unavailable' | 'expired'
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
