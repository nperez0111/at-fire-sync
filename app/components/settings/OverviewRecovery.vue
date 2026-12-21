<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PreparedUnlock } from '../../../src/client/library-unlock'
import { accountSources } from '../../composables/useBrowserTrust'
import Panel from '../unlock/Panel.vue'
import { useOverview } from './useOverview'

const { account, browser, info, status } = useOverview()
const { trust, pending } = browser
const entering = ref(false)
const states = {
  checking: 'Checking this browser…',
  automatic: 'Key saved in this browser',
  paused: 'Key saved in this browser · automatic unlock paused',
  none: 'No saved key in this browser',
  forgotten: 'Saved key removed from this browser',
  unavailable: 'Couldn’t check saved access in this browser',
}
const preview = computed(() => {
  const { collections } = status.value
  const tabs = collections?.tabs?.count
  const devices = collections?.clients?.count
  if (tabs && devices) return 'open tabs and devices'
  if (tabs) return 'open tabs'
  if (devices) return 'devices'
  return undefined
})
const canEnter = computed(
  () =>
    !!preview.value &&
    !!account.value.binding &&
    !pending.value &&
    (trust.value === 'none' || trust.value === 'forgotten' || trust.value === 'paused'),
)
const canReviewReset = computed(
  () =>
    (account.value.linked || !!info.value.collections) &&
    status.value.spaceIssue !== 'format' &&
    !(info.value.failed && status.value.error === 'format'),
)

watch(
  [...accountSources(() => account.value), canEnter, preview],
  () => {
    entering.value = false
  },
  { flush: 'sync' },
)

async function verify(prepared: PreparedUnlock, signal: AbortSignal) {
  // Verify the Space's key bundle before Panel saves access. Each preview
  // reads its own records only after the shared browser observer updates.
  const collection = status.value.collections?.tabs?.count ? 'tabs' : 'clients'
  const { openCollectionReader } = await import('../../../src/client/collections/reader')
  signal.throwIfAborted()
  await openCollectionReader(prepared, collection, signal)
}
</script>

<template>
  <div class="overview-recovery">
    <div class="recovery-details">
      <h2>Recovery key</h2>
      <p class="state" role="status">
        <svg
          v-if="trust === 'automatic'"
          width="21"
          height="21"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="m7 12 3 3 7-7" />
        </svg>
        {{ states[trust] }}
      </p>
      <p v-if="trust === 'automatic' || trust === 'paused'">
        Keep a safe copy outside this browser.
      </p>
      <p v-else-if="info.newAccount">
        Firefox setup will give you a recovery key. Save a copy before you connect.
      </p>
      <p v-else-if="trust === 'unavailable'">
        Overview needs browser storage to unlock previews. Check your browser settings and reload.
      </p>
      <p v-if="canEnter">Use your recovery key to see your {{ preview }} here.</p>
      <p v-else-if="!info.newAccount && (trust === 'none' || trust === 'forgotten')">
        Keep your working devices signed in. Look for your key in your password manager or Downloads
        folder.
      </p>
    </div>
    <template v-if="canEnter">
      <button
        type="button"
        :class="entering ? 'af-small' : 'af-action'"
        :aria-expanded="entering"
        @click="entering = !entering"
      >
        {{ entering ? 'Cancel unlock' : 'Enter recovery key' }}
      </button>
      <Panel v-if="entering" :account="account" title="Unlock Overview" :open="verify">
        <p role="status">Saved access is unavailable. Reload to try again.</p>
      </Panel>
    </template>
    <div v-if="!info.newAccount" class="recovery-actions">
      <a class="af-small" href="/settings/recovery">
        {{ account.linked ? 'Recovery options' : 'How to recover your key' }}
      </a>
      <details v-if="canReviewReset">
        <summary>About resetting Sync</summary>
        <p id="reset-warning">
          A reset permanently deletes your synced data and passkey backups. It disconnects all
          devices on this server.
        </p>
        <a class="af-small" href="/reset" aria-describedby="reset-warning">Reset Sync…</a>
      </details>
    </div>
  </div>
</template>

<style scoped>
.overview-recovery {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  overflow-wrap: anywhere;
  font: 14px/1.45 var(--sans);
}
.recovery-details {
  display: grid;
  gap: 4px;
}
.overview-recovery .state {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.overview-recovery .state svg {
  flex: none;
  margin-block-start: calc((1lh - 21px) / 2);
}
.overview-recovery > .recovery-actions {
  display: grid;
  justify-items: start;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  width: 100%;
}
.overview-recovery > button,
.overview-recovery .recovery-actions a {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  text-align: center;
  min-height: 44px;
  padding: 8px 14px;
  font-size: 14px;
  text-decoration: none;
}
.overview-recovery .recovery-actions > a {
  padding-inline: 8px;
  margin-inline-start: -8px;
  border-color: transparent;
  border-radius: 8px;
  font-weight: 600;
}
.recovery-actions details {
  width: 100%;
  border-top: 1px solid var(--line);
  padding-top: 2px;
}
.recovery-actions details summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  border-radius: 6px;
  color: var(--muted);
  font-weight: 500;
  font-size: 13px;
}
.recovery-actions summary::-webkit-details-marker {
  display: none;
}
.recovery-actions summary::after {
  content: '';
  flex: none;
  width: 7px;
  height: 7px;
  margin-right: 8px;
  border-right: 2px solid;
  border-bottom: 2px solid;
  transform: rotate(45deg);
}
.recovery-actions details[open] summary {
  margin-bottom: 4px;
}
.recovery-actions details[open] summary::after {
  transform: rotate(225deg);
}
.recovery-actions summary:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
.recovery-actions summary:is(:hover, :focus-visible) {
  color: var(--accent);
}
.recovery-actions summary:active {
  background-color: var(--soft);
}
@media (prefers-reduced-motion: no-preference) {
  .recovery-actions summary {
    transition:
      color 140ms ease-out,
      background-color 140ms ease-out;
  }
  .recovery-actions summary::after {
    transition: transform 180ms ease-out;
  }
}
.recovery-actions details a {
  margin-top: 12px;
  color: var(--error);
}
h2 {
  margin: 0 0 4px;
  font-size: 20px;
  font-weight: 680;
  line-height: 30px;
  letter-spacing: -0.025em;
}
p {
  margin: 0;
  color: var(--muted);
}
.state {
  color: var(--ink);
  font-weight: 650;
  font-size: 16px;
}
.state svg {
  color: light-dark(#137359, #84dec3);
}
.overview-recovery :deep(#entry) {
  margin: 0;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
}
.overview-recovery :deep(.intro) {
  display: none;
}
</style>
