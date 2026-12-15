export const select = (id) => document.querySelector(id)
export const status = select('.af-setup output')
export const recovery = select('#recovery')
const binding = select('[data-account-binding]')?.dataset.accountBinding
export class KeyMismatch extends Error {}

export function saveKey(value = recovery.value) {
  const download = document.createElement('a')
  download.download = `at-fire-sync-recovery-key-${value.slice(0, 13)}.txt`
  download.href = URL.createObjectURL(new Blob([value + '\n'], { type: 'text/plain' }))
  download.click()
  setTimeout(() => URL.revokeObjectURL(download.href), 1000)
}

export async function lastSync() {
  try {
    const response = await fetch('/sync-status', {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })
    if (response.ok) {
      const { lastSuccess } = await response.json()
      if (lastSuccess === null) return 0
      if (Number.isSafeInteger(lastSuccess)) return lastSuccess
    }
  } catch {
    // A failed status check must never restart the Firefox login flow.
  }
}

export async function post(path, data) {
  const r = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(binding && { 'x-account-binding': binding }),
    },
    body: JSON.stringify(data),
  })
  if (r.status === 409 && (path === '/finish' || path === '/pair/start')) {
    const conflict = await r.json().catch(() => null)
    if (conflict?.code === 'unsupported_format')
      throw Error(
        'This server can’t read the Sync format in your Space. Check your local Firefox data first, then review the reset options at /reset. Resetting erases the synced copy and disconnects all devices.',
      )
    if (conflict?.code === 'recovery_key_mismatch')
      throw new KeyMismatch(
        'Recovery key does not match. Check the account, then try another saved file or the key in your password manager.',
      )
  }
  if (path.startsWith('/pair/') && !r.ok)
    throw Error('Pairing expired or unavailable. Start over at /pair on your computer.')
  if (r.status === 409 && path.startsWith('/passkey/'))
    throw Error(
      'Couldn’t update passkeys. Check for duplicate names or credentials and reload to see the latest list.',
    )
  if (r.status === 409 && path === '/begin')
    throw Error('A Sync reset is in progress. Finish the reset before signing in again.')
  if (r.status === 409)
    throw Error('Couldn’t verify your Firefox Space. Reload the page and try again.')
  if (r.status === 401 || r.status === 403)
    throw Error(
      'Sign-in expired. Save your recovery key, then sign in again from Firefox Settings → Sync.',
    )
  if (!r.ok)
    throw Error(
      r.status >= 500
        ? 'Service unavailable. Try again shortly.'
        : 'Check that you granted access to your Firefox Space when signing in with your Atmosphere account.',
    )
  return r.json()
}
