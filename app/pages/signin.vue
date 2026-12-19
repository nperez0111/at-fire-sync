<script setup lang="ts">
import { destination, signinStatus, type SigninPage } from '../../shared/auth'
import ActorPicker from '../components/auth/ActorPicker.vue'

const { picker, returnTo } = useRoute().query
const query =
  picker === undefined
    ? 'returnTo=' + destination(returnTo)
    : 'picker=' + (typeof picker === 'string' && /^[\w-]{43}$/.test(picker) ? picker : 'invalid')
const page = await usePageData<SigninPage>('/api/signin?' + query)
const status = signinStatus(page.error, useRequestEvent()?.res)
const account = page.target.startsWith('/settings')
const heading =
  page.target === '/pair'
    ? 'Pair a mobile device'
    : page.target === '/bookmarks'
      ? 'Open your Firefox bookmarks'
      : account
        ? 'Account & devices'
        : 'Sign in to Firefox'
const errors = {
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
    <div class="eyebrow">AT Fire Sync</div>
    <h1>{{ heading }}</h1>
    <p v-if="page.target === '/pair' || page.target === '/bookmarks'">
      Sign in with the same Atmosphere account you use for Sync. Then unlock with your passkey or
      recovery key.
    </p>
    <p v-else-if="account">
      Sign in with your Bluesky or other Atmosphere account to manage your Firefox devices.
    </p>
    <p v-else>
      Sign in with your Bluesky or other Atmosphere account. Your provider will ask you to approve
      access to your Firefox Space.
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
        <label for="handle">Handle or username</label>
        <input v-if="page.picker" type="hidden" name="picker" :value="page.picker" />
        <input type="hidden" name="return" :value="page.target" />
        <ActorPicker :initial="page.handle" :error="error ? 'login-error' : undefined" />
      </form>
      <p>You’ll enter your password only on your provider’s site.</p>
    </template>
    <a href="/setup">View setup instructions</a>
    <p v-if="page.target === '/bookmarks'">
      <a href="/bookmarks?demo">Explore a sample library</a>
    </p>
  </section>
</template>

<style scoped>
#login-error {
  color: var(--error);
}
.error-details {
  margin: 20px 0;
  padding: 14px 18px;
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow-wrap: anywhere;
}
.error-details summary {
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
</style>
