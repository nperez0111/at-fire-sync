<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import KeyEntry from '../../components/KeyEntry.vue'
import PasskeyPanel from '../../components/PasskeyPanel.vue'
import AccountActions from '../../components/settings/AccountActions.vue'
import AccountSheet from '../../components/settings/AccountSheet.vue'
import { validateKey } from '../../../src/client/verify.ts'

const data = await usePageData<{ unlinked: true } | { checksum: string; binding: string }>(
  '/api/settings/recovery',
)
const linked = 'checksum' in data ? data : null
const backup = ref<InstanceType<typeof KeyEntry> | null>(null)
const checking = ref(false)
const verdict = ref('')
const failed = ref(false)
let revision = 0
function input() {
  revision++
  verdict.value = ''
  failed.value = false
}
function clear() {
  backup.value?.clear()
  input()
}
onMounted(() => window.addEventListener('pagehide', clear))
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', clear)
  clear()
})
async function verify() {
  if (!linked || checking.value || !backup.value) return
  const value = backup.value.take()
  input()
  const current = revision
  checking.value = true
  try {
    await validateKey(value, linked.checksum)
    if (current === revision) verdict.value = 'This recovery key matches your Sync account.'
  } catch (error) {
    if (current === revision) {
      failed.value = true
      verdict.value = error instanceof Error ? error.message : 'Couldn’t check the key. Try again.'
    }
  } finally {
    checking.value = false
  }
}
</script>
<template>
  <AccountSheet
    class="security"
    :back-href="linked ? '/settings/account#security' : '/settings'"
    :back-label="linked ? 'Back to account security' : 'Back to overview'"
    heading="Passkeys &amp; recovery"
  >
    <template v-if="!linked">
      <section class="unlinked">
        <h2>Open your synced data</h2>
        <p>
          Firefox isn’t linked to this account on this server. A key saved in this browser can
          unlock your Space without linking Firefox.
        </p>
        <AccountActions>
          <a class="pill primary" href="/settings/account#data">View Space collections</a>
        </AccountActions>
      </section>
      <section class="unlinked">
        <h2>Need to link Firefox?</h2>
        <p>
          <strong>Keep your working devices signed in.</strong> Use your existing recovery key to
          link Firefox before checking a key or managing passkeys here.
        </p>
        <p>
          Check your password manager or Downloads. Set up a passkey on another server? Open
          Passkeys &amp; recovery there with the same Atmosphere account.
        </p>
        <p class="guard">
          <strong>Expecting existing data?</strong> If you see a new key, stop and check your
          account and server address.
        </p>
        <AccountActions>
          <a class="pill" href="/setup">Firefox setup instructions</a>
        </AccountActions>
      </section>
    </template>
    <p v-else class="guidance">
      <strong>Keep your working devices signed in.</strong>
      Your recovery key does not expire. You have 15 minutes to download it in the browser where you
      connected Firefox or unlocked Pair. Signing out or locking Sync ends access early.
    </p>
    <div v-if="linked" id="verification" :data-account-binding="linked.binding">
      <PasskeyPanel :checksum="linked.checksum" @clear-backup="clear">
        <h2>Check a saved recovery key</h2>
        <p>
          Paste the key from your password manager or choose your downloaded file. Your browser
          checks for a match without sending the key anywhere.
        </p>
        <KeyEntry
          ref="backup"
          label="Saved recovery key"
          :disabled="checking"
          @input="input"
          @submit="verify"
        />
        <button type="button" class="pill primary" id="verify" :disabled="checking" @click="verify">
          Check key locally
        </button>
        <p role="status" id="verdict" :class="{ failed }">
          {{ checking ? 'Checking key locally…' : verdict }}
        </p>
      </PasskeyPanel>
    </div>
    <section v-if="linked" class="last-resort">
      <h2>Still can’t recover your key?</h2>
      <p>
        Back up your local data first. Resetting Sync permanently deletes synced data and passkey
        backups from your Space and disconnects every device.
      </p>
      <a class="pill" href="/reset">Review reset options</a>
    </section>
  </AccountSheet>
</template>
<style scoped>
.security :deep(:is(section, dialog)) {
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: clamp(1rem, 3vw, 1.65rem);
}
.security :deep(:is(h2, form, fieldset, ul)) {
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
.security :deep(p) {
  margin: 0.8rem 0;
}
.security :deep(p:empty) {
  margin: 0;
}
.guidance strong {
  display: block;
  color: var(--ink);
}
.security .guidance {
  background: var(--soft);
  border-radius: 12px;
  padding: 14px 16px;
  margin-bottom: 1rem;
}
.unlinked + .unlinked {
  margin-top: 16px;
}
.unlinked strong {
  color: var(--ink);
}
.security .unlinked {
  font-size: 0.94rem;
  line-height: 1.45;
}
.unlinked .guard {
  padding: 12px;
  background: var(--soft);
  border-radius: 10px;
}
.security :deep(h2) {
  font-size: 1.25rem;
  line-height: 1.25;
}
.security :deep(summary:not([hidden])) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  list-style: none;
  min-height: 44px;
  padding: 10px;
  border-radius: 10px;
  cursor: pointer;
  color: var(--accent);
  font-weight: 600;
}
.security :deep(summary:is(:hover, :focus-visible)),
.security :deep(details[open] > summary) {
  background: var(--soft);
}
.security :deep(summary::-webkit-details-marker) {
  display: none;
}
.security :deep(summary::after) {
  content: '';
  width: 8px;
  height: 8px;
  flex: none;
  border-right: 2px solid;
  border-bottom: 2px solid;
  transform: translateY(-2px) rotate(45deg);
}
.security :deep(details[open] > summary::after) {
  transform: translateY(2px) rotate(225deg);
}
.security :deep([role='status']:not(:empty, #passkey-info)) {
  padding: 12px;
  background: var(--soft);
  color: var(--ink);
  border-radius: 10px;
  font-weight: 600;
}
.security #verdict.failed:not(:empty) {
  color: var(--error);
  border-inline-start: 3px solid;
  background: color-mix(in srgb, var(--error) 7%, var(--panel));
}
.security :deep(input:focus) {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
}
.security :deep(input:is(:disabled, [readonly])) {
  background: var(--soft);
  color: var(--muted);
}
.security :deep(button:disabled) {
  opacity: 0.6;
  cursor: wait;
}
@media (prefers-reduced-motion: no-preference) {
  .security :deep(summary::after) {
    transition: transform 160ms ease-out;
  }
  .security :deep(:is(summary, button, input)) {
    transition:
      background-color 160ms ease-out,
      border-color 160ms ease-out,
      box-shadow 160ms ease-out,
      opacity 160ms ease-out;
  }
  .security :deep([role='status']:not(:empty)) {
    animation: feedback 160ms ease-out;
  }
  @keyframes feedback {
    from {
      opacity: 0.65;
    }
  }
}
.security .last-resort {
  margin-top: 1rem;
}
.last-resort .pill {
  border-color: var(--border);
  min-height: 44px;
}
.last-resort h2 {
  font-size: 1.2rem;
}
.security :deep(button:not([hidden])) {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  min-height: 44px;
  padding: 0.55rem 0.8rem;
  margin: 0.2rem 0.25rem 0.2rem 0;
  font-size: 0.9rem;
  font-weight: 600;
}
.security
  :deep(button:not([hidden], .danger, [id^='remove-passkey-']):enabled:is(:hover, :focus-visible)) {
  border-color: currentColor;
  box-shadow: 0 0 0 2px var(--line);
}
</style>
