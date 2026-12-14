import { setCookie, type H3Event } from 'h3'

export function redirectWithCookie(event: H3Event, name: string, value: string, location: string) {
  setCookie(event, name, value, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 600,
  })
  return new Response(null, { status: 303, headers: { location } })
}
