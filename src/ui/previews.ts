import { collectionPath } from '../../shared/auth.ts'

// Only static copy and paths belong in previews. In particular, never share
// OAuth parameters, pairing channels or values from a signed-in account.
const cards = {
  '/': [
    'Sync Firefox with your AT Protocol Space',
    'Sync Firefox bookmarks, tabs, history and passwords through your own AT Protocol Space. AT Fire Sync is open source and you can host it yourself.',
    'night-flight',
  ],
  '/setup': [
    'Set up Firefox Sync',
    'Connect Firefox on desktop, iPhone, iPad or Android with step-by-step instructions and troubleshooting tips.',
    'setup-guide',
  ],
  '/setup/mozilla': [
    'Switch back to Mozilla',
    'Restore the default account and Sync servers in desktop Firefox and sign back in to use Mozilla services such as the built-in VPN.',
    'setup-guide',
  ],
  '/setup/ios': [
    'Set up Firefox Sync on iOS',
    'Follow the illustrated guide to connect Firefox on your iPhone or iPad and check your first sync.',
    'setup-ios',
  ],
  '/setup/android': [
    'Set up Firefox Sync on Android',
    'Follow the illustrated guide to connect Firefox on Android and check your first sync.',
    'setup-android',
  ],
  '/privacy': [
    'Privacy',
    'Learn what Firefox encrypts, what your AT Protocol Space stores and what AT Fire Sync can see.',
    'og/privacy',
  ],
  '/signin': [
    'Sign in',
    'Use your Bluesky or other Atmosphere account to sign in to AT Fire Sync.',
    'og/signin',
  ],
  '/connect': [
    'Connect Firefox',
    'Connect this Firefox profile to your Space with your Sync recovery key or passkey.',
    'og/connect',
  ],
  '/pair': [
    'Pair a mobile device',
    'Scan a QR code from your computer to connect Firefox on your phone or tablet.',
    'og/pair',
  ],
  '/bookmarks': [
    'Firefox bookmarks',
    'Browse, search and organize your Firefox bookmarks. Your library unlocks in this browser.',
    'og/bookmarks',
  ],
  '/zen': ['Zen Spaces', 'Browse and organize tabs synced from your Zen spaces.', 'og/zen'],
  '/passwords': ['Firefox passwords', 'Browse and edit saved Firefox logins.', 'og/collections'],
  '/devices': ['Devices', 'Browse and rename devices in your Space.', 'og/collections'],
  '/history': [
    'Firefox history',
    'Browse and search synced Firefox visits in this browser.',
    'og/collections',
  ],
  '/settings/collections': [
    'Collection inspector',
    'Inspect a Firefox Sync collection in your browser.',
    'og/collections',
  ],
  '/settings': [
    'Overview',
    'Check your latest sync, manage connected devices and review recovery options.',
    'og/settings',
  ],
  '/settings/account': [
    'Account',
    'Review your AT Fire Sync account and the data stored in your Space.',
    'og/account',
  ],
  '/settings/clients': [
    'Connected devices',
    'See which devices sync with your account, rename them or disconnect a device.',
    'og/devices',
  ],
  '/settings/recovery': [
    'Passkeys & recovery',
    'Check your saved Firefox Sync recovery key and manage passkeys that unlock it.',
    'og/recovery',
  ],
  '/reset': [
    'Reset Firefox Sync',
    'Lost your recovery key? Review what resetting clears from your Space and what stays on your devices.',
    'og/reset',
  ],
  '/settings/delete': [
    'Delete your account',
    'Review what deleting your AT Fire Sync account removes and choose whether to keep your synced data in your Space.',
    'og/delete',
  ],
} as const

type PagePath = keyof typeof cards

export function previewPath(path: string): PagePath | '' {
  const page = path.replace(/\/+$/, '') || '/'
  if (collectionPath(page)) return '/settings/collections'
  if (page === '/pair/supp') return '/pair'
  return Object.hasOwn(cards, page) ? (page as PagePath) : ''
}

export function preview(path: PagePath | '') {
  const [title, description, file] = cards[path || '/signin']
  const home = path === '/'
  return {
    title,
    label: home ? `AT Fire Sync — ${title}` : `${title} | AT Fire Sync`,
    description,
    image: `/${file}.png`,
    imageAlt: home
      ? 'AT Fire Sync. One Firefox. In your orbit. A fox in a spacesuit floats above Earth.'
      : `AT Fire Sync: ${title}`,
    indexable: home || path === '/privacy' || path.startsWith('/setup'),
  }
}
