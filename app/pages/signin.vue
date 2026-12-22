<script setup lang="ts">
import {
  collectionPath,
  libraryPath,
  signinTarget,
  signinStatus,
  type SigninPage,
} from '../../shared/auth'
import ActorPicker from '../components/auth/ActorPicker.vue'

const { picker } = useRoute().query
const params = useRequestURL().searchParams
const query =
  picker === undefined
    ? 'returnTo=' + signinTarget(params)
    : 'picker=' + (typeof picker === 'string' && /^[\w-]{43}$/.test(picker) ? picker : 'invalid')
const page = await usePageData<SigninPage>('/api/signin?' + query)
const status = signinStatus(page.error, useRequestEvent()?.res)
const account = page.target.startsWith('/settings')
const signedIn = useState('navigation-session', () => false)
const session = useRequestEvent()?.context.navigationSession as (() => Promise<boolean>) | undefined
if (session && page.target === '/settings' && !picker && !page.error) {
  onServerPrefetch(async () => {
    signedIn.value = await session().catch(() => false)
  })
}
const library = libraryPath(page.target)
const headings: Partial<Record<SigninPage['target'], string>> = {
  '/passwords': 'Open your Firefox passwords',
  '/devices': 'Open your synced devices',
  '/history': 'Open your Firefox history',
  '/zen': 'Open your Zen Spaces',
  '/pair': 'Pair a mobile device',
  '/bookmarks': 'Open your Firefox bookmarks',
  '/connect': 'Connect Firefox to Sync',
}
const heading = collectionPath(page.target)
  ? 'Open your Sync collection'
  : (headings[page.target] ?? 'Log in to your dashboard')
const errors = {
  closed: [
    'This server isn’t accepting new accounts. Try an account already set up here or ask the operator to allow your DID.',
    'Check account access',
  ],
  handle: [
    'We couldn’t verify this handle. Check the spelling and include the full domain, like alice.bsky.social. If it looks right, try again later.',
    'Verify handle',
  ],
  provider: [
    'We couldn’t reach your sign-in provider. Try again shortly.',
    'Find sign-in provider',
  ],
  denied: [
    'Sign in again and allow AT Fire Sync to create and access your Firefox Space.',
    'Authorize Space access',
  ],
  unavailable: [
    'Check that your provider supports Spaces and try again later.',
    'Check Space availability',
  ],
  expired: [
    'Sign-in expired or was opened in another tab. Restart sign-in from Firefox.',
    'Verify sign-in session',
  ],
} as const
const error = page.error && errors[page.error]
</script>

<template>
  <section class="sheet">
    <div v-if="page.target === '/connect'" class="eyebrow firefox">
      <img src="/mark.svg" width="36" height="36" alt="" /> Firefox setup
    </div>
    <h1 v-if="page.error === 'expired'">Restart sign-in</h1>
    <template v-else>
      <template v-if="signedIn && page.target === '/settings' && !picker && !error">
        <h1>Sign in again</h1>
        <p>Already signed in? <a href="/settings">Return to your dashboard</a>.</p>
      </template>
      <h1 v-else>{{ heading }}</h1>
      <p v-if="page.target === '/pair'">
        On your computer, log in with the Atmosphere account you use for Sync. You’ll need Firefox
        connected on this server before you can pair a phone or tablet.
      </p>
      <p v-else-if="library">
        Log in with the same Atmosphere account you use for Sync. Unlock with your passkey or
        recovery key if prompted.
      </p>
      <p v-else-if="account">
        Use your Bluesky or other Atmosphere account. If you already sync, use the same handle as in
        Firefox.
      </p>
      <p v-else>Enter your Bluesky or other Atmosphere handle to link this Firefox profile.</p>
    </template>
    <p v-if="page.closed && !error">
      Sign-ups are closed. You can still sign in if you’ve set up Sync here or the operator has
      invited you.
    </p>
    <template v-if="error">
      <p role="alert" id="login-error">{{ error[0] }}</p>
      <details class="error-details">
        <summary>Error details</summary>
        <dl>
          <dt>Step</dt>
          <dd>{{ error[1] }}</dd>
          <dt>AT Fire Sync</dt>
          <dd>HTTP {{ status }}</dd>
        </dl>
      </details>
    </template>
    <template v-if="page.error !== 'expired'">
      <form action="/login" method="post">
        <label for="handle">Full handle</label>
        <input v-if="page.picker" type="hidden" name="picker" :value="page.picker" />
        <input type="hidden" name="return" :value="page.target" />
        <ActorPicker :initial="page.handle" :error="error ? 'login-error' : undefined" />
      </form>
      <p class="notice">
        Choose “Continue” to visit your provider and approve access to your Firefox Space.
        <strong>Enter your password only on your provider’s site.</strong>
        <a href="/privacy#suggestions">How handle suggestions work</a>
      </p>
    </template>
    <section v-if="account && !library" class="alternative">
      <h2>Want to connect Firefox?</h2>
      <p>Logging in here won’t link a device. Start in Firefox’s Sync settings.</p>
      <a class="pill" href="/setup">Set up Firefox Sync</a>
    </section>
    <a v-else-if="page.target === '/pair'" href="/setup#add">View pairing instructions</a>
    <a v-else class="setup" :class="{ 'pill primary': page.error === 'expired' }" href="/setup">
      {{ page.error === 'expired' ? 'Restart from the setup guide' : 'View setup instructions' }}
    </a>
    <p v-if="page.target === '/bookmarks'">
      <a href="/bookmarks?demo">Explore a sample library</a>
    </p>
  </section>
</template>

<style scoped>
.sheet {
  margin-top: clamp(1.25rem, 4vw, 3.5rem);
}
h1 {
  margin: 0 0 0.75rem;
  font-size: clamp(2rem, 4vw, 3rem);
  text-wrap: balance;
}
h1 + p,
.notice {
  margin: 0 0 1rem;
}
form {
  margin-top: 1.25rem;
}
form:focus-within label,
.error-details[open] summary,
.sheet a:not(.pill):is(:hover, :focus-visible, :active) {
  color: var(--focus);
}
@media (prefers-reduced-motion: no-preference) {
  label,
  .error-details summary,
  .sheet a {
    transition:
      color var(--motion-fast) var(--motion-ease),
      background-color var(--motion-fast) var(--motion-ease);
  }
}
.setup {
  text-align: center;
}
.notice {
  margin-top: 0.75rem;
  font-size: 0.94rem;
  line-height: 1.5;
}
.notice strong {
  display: block;
  margin-top: 0.4rem;
  color: var(--ink);
}
.notice a,
.sheet > a:not(.pill) {
  display: flex;
  align-items: center;
  min-height: 44px;
  width: fit-content;
  padding-block: 0.35rem;
}
.alternative {
  border-top: 1px solid var(--line);
  margin-top: 1.5rem;
  padding-top: 1.25rem;
}
h2 {
  font-size: 1.3rem;
  letter-spacing: -0.03em;
}
.alternative p {
  margin: 0.4rem 0 0.8rem;
}
.firefox {
  margin-bottom: 0.75rem;
  display: flex;
  align-items: center;
  gap: 0.75rem;
}
#login-error {
  color: var(--error);
  padding: 0.75rem 1rem;
  border-inline-start: 3px solid;
  background: var(--panel);
}
.error-details {
  margin: -0.5rem 0 1rem;
  overflow-wrap: anywhere;
}
.error-details summary {
  padding-block: 0.55rem;
  color: var(--accent);
  cursor: pointer;
  font-weight: 600;
}
.error-details dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 16px;
  margin-bottom: 0;
}
.error-details dt {
  color: var(--muted);
}
.error-details dd {
  margin: 0;
}
@media (max-width: 32rem) {
  .sheet {
    margin-block: 1rem 2rem;
    font-size: 0.95rem;
    line-height: 1.5;
  }
  h1 {
    font-size: 1.85rem;
  }
  .alternative {
    margin-top: 1rem;
    padding-top: 1rem;
  }
  .pill {
    width: 100%;
  }
}
</style>
