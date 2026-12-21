// IDs are already hashed where required. Scans use the same names as writes.
function family(kind: string) {
  const prefix = kind + ':'
  return Object.assign((id: string) => prefix + id, { kind, prefix, end: kind + ';' })
}

const batch = family('batch')

export const keys = {
  oauthSigningKey: 'oauth-signing-key',
  at: family('at'),
  state: family('state'),
  loginFlow: family('login-flow'),
  browser: family('browser'),
  continuity: family('browser-continuity'),
  mobileBrowser: family('mobile-browser'),
  login: family('login'),
  onboarding: family('onboarding'),
  unlock: family('unlock'),
  setupDraft: family('setup-draft'),
  settingsNotice: family('settings-notice'),
  display: family('display'),
  displayMiss: family('display-miss'),
  avatar: family('avatar'),
  qr: family('qr'),
  pairTransfer: family('pair-transfer'),

  resetStart: family('reset-start'),
  deleteStart: family('delete-start'),
  resetAuth: family('reset-auth'),
  resetFlow: family('reset-flow'),
  resetComplete: family('reset-complete'),
  resetPending: family('reset-pending'),
  resetAt: family('reset-at'),
  deletedAt: family('deleted-at'),

  link: family('link'),
  retainedSpace: family('recover2'),
  uid: family('uid'),
  session: family('session'),
  access: family('access'),
  code: family('code'),
  mobileSession: family('mobile-session'),
  mobileRefresh: family('mobile-refresh'),
  mobileCode: family('mobile-code'),
  mobileAccess: family('mobile-access'),
  hawkGrant: family('hawk-grant'),
  activity: family('activity'),
  nonce: family('nonce'),
  devices: family('devices'),
  deviceGrant: (did: string, id: string) => `device-grant:${did}:${id}`,
  commands: (did: string, id?: string, index = '') =>
    id === undefined ? `commands:${did}:` : `commands:${did}:${id}:${index}`,
  syncStatus: family('sync-status'),
  existing: family('existing'),
  batch: (owner: string, id: string) => batch(`${owner}:${id}`),
  batchPrefix: batch.prefix,
}
