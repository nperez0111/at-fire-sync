export const select = (id) => document.querySelector(id)
export const status = select('.af-setup output')
export const recovery = select('#recovery')
export const connect = select('#connect')
export const generate = select('#generate')
export async function post(path, data) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (path.startsWith('/pair/') && !r.ok && r.status !== 409)
    throw Error('Pairing expired or unavailable. Start over at /pair on your computer.')
  if (r.status === 409)
    throw Error('Recovery key does not match. Paste the original key saved for this AT account.')
  if (r.status === 401 || r.status === 403)
    throw Error(
      'Sign-in expired. Save your recovery key, then sign in again from Firefox Settings → Sync.',
    )
  if (!r.ok)
    throw Error(
      r.status >= 500
        ? 'Service unavailable. Try again shortly.'
        : 'Check that you granted access to your Firefox Space when signing in with your AT account.',
    )
  return r.json()
}
