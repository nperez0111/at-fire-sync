export function firefox(command, data, platform) {
  // Firefox waits for the profile dialog. Leave time to finish the 120s login transaction.
  const profilePrompt = !platform && command === 'can_link_account'
  return new Promise((resolve, reject) => {
    const messageId = platform ? String(Date.now()) : crypto.randomUUID()
    const timer = setTimeout(
      () => {
        cleanup()
        reject(
          Error(
            profilePrompt
              ? 'Firefox hasn’t replied. Check for a profile dialog. If it’s still open, cancel it before trying again.'
              : platform
                ? 'Open sign-in from Firefox Settings, not a browser tab.'
                : 'Open this page in a configured Firefox desktop profile.',
          ),
        )
      },
      profilePrompt ? 90000 : 15000,
    )
    const cleanup = () => {
      clearTimeout(timer)
      removeEventListener('WebChannelMessageToContent', receive)
    }
    function receive(event) {
      const detail = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail
      if (detail?.id !== 'account_updates' || String(detail.message?.messageId) !== messageId)
        return
      cleanup()
      if (detail.message.error) reject(Error('Firefox rejected ' + command))
      else resolve(detail.message.data)
    }
    addEventListener('WebChannelMessageToContent', receive)
    const detail = {
      id: 'account_updates',
      message: { command: 'fxaccounts:' + command, messageId, data },
    }
    dispatchEvent(
      new CustomEvent('WebChannelMessageToChrome', {
        detail: platform === 'ios' ? detail : JSON.stringify(detail),
      }),
    )
    // The mobile web view dismisses without acknowledging this message.
    if (platform && (command === 'login' || command === 'oauth_login')) {
      cleanup()
      resolve()
    }
  })
}
export async function deliver(account, sessionToken, code, state, platform, action = 'signin') {
  await firefox(
    'login',
    { ...account, verified: !!platform, sessionToken, services: { sync: {} } },
    platform,
  )
  await firefox(
    'oauth_login',
    { code, state, ...(platform === 'android' && { action, services: { sync: {} } }) },
    platform,
  )
}
