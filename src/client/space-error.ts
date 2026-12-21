const messages = new Map([
  [
    'recovery_key_mismatch',
    'This recovery key doesn’t match your Firefox Space. Check the account and use its saved key.',
  ],
  ['reset_in_progress', 'A Sync reset is in progress. Return to the reset page to finish it.'],
  [
    'missing_generation',
    'Your Firefox Space is missing its Sync generation. Check the account and server with your administrator before resetting anything.',
  ],
  [
    'space_not_found',
    'No Firefox Space found. Check the account and connect Firefox to this server from Firefox Settings.',
  ],
  [
    'unsupported_format',
    'This server can’t read your Firefox Space format. Ask your administrator to check the server version.',
  ],
  [
    'missing_snapshot',
    'Your Firefox Space is missing its Sync snapshot. Keep your local data and contact your administrator before resetting anything.',
  ],
])

// Only display local guidance, even if a proxy returned HTML or an unfamiliar error.
export function spaceReason(code: unknown) {
  if (typeof code !== 'string') return
  const message = messages.get(code)
  if (!message) return
  return {
    message,
    generationChanged:
      code === 'recovery_key_mismatch' ||
      code === 'reset_in_progress' ||
      code === 'missing_generation',
  }
}

export async function spaceError(response: Response) {
  if (response.ok) return
  const body = await response.json().catch(() => undefined)
  return spaceReason(body?.code)
}
