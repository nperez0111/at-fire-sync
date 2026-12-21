<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import KeyEntry from '../../components/KeyEntry.vue'
import PasskeyPanel from '../../components/PasskeyPanel.vue'
import AccountBack from '../../components/settings/AccountBack.vue'
import { validateKey } from '../../../src/client/verify.ts'

const data = await usePageData<{ unlinked: true } | { checksum: string; binding: string }>(
  '/api/settings/recovery',
)
const linked = 'checksum' in data ? data : null
const backup = ref<InstanceType<typeof KeyEntry> | null>(null)
const checking = ref(false)
const verdict = ref('')
let revision = 0
function input() {
  revision++
  verdict.value = ''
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
    if (current === revision && error instanceof Error) verdict.value = error.message
  } finally {
    checking.value = false
  }
}
</script>
<template>
  <section class="sheet security">
    <AccountBack v-if="linked" href="/settings/account#security">
      Back to account security
    </AccountBack>
    <AccountBack v-else href="/settings">Back to overview</AccountBack>
    <h1>Passkeys &amp; recovery</h1>
    <template v-if="!linked">
      <section class="unlinked">
        <h2>Firefox isn’t linked to this account on this server</h2>
        <p>
          A key saved in this browser can unlock data in your Space. Saving it doesn’t connect
          Firefox to this server.
        </p>
        <div class="account-actions">
          <a class="pill primary" href="/settings/account#data">View Space collections</a>
        </div>
      </section>
      <section class="unlinked">
        <h2>Find your recovery key</h2>
        <p><strong>Keep your working devices signed in.</strong></p>
        <p>Look in your password manager or Downloads folder.</p>
        <p>
          Set up a passkey on another server? Open Passkeys &amp; recovery there with the same
          Atmosphere account.
        </p>
      </section>
      <section class="unlinked">
        <h2>Connect Firefox here</h2>
        <p>
          Use your existing key to link Firefox before checking a key or managing passkeys here.
        </p>
        <p>
          <strong>Expecting existing data?</strong> If you see a new key, stop and check your
          account and server address.
        </p>
        <div class="account-actions">
          <a class="pill" href="/setup">Firefox setup instructions</a>
        </div>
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
        <p role="status" id="verdict">{{ checking ? 'Checking key locally…' : verdict }}</p>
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
  </section>
</template>
<style scoped src="../../components/settings/account-actions.css"></style>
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
.unlinked p:last-child {
  margin-bottom: 0;
}
.security :deep(h2) {
  font-size: 1.25rem;
  line-height: 1.25;
}
.security :deep(summary) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  list-style: none;
  min-height: 44px;
  padding-block: 10px;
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
#verdict:not(:empty) {
  padding: 12px;
  background: var(--soft);
  color: var(--ink);
  border-radius: 10px;
  font-weight: 600;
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
.security :deep(button:not([hidden]):enabled:hover) {
  border-color: currentColor;
  box-shadow: 0 0 0 2px var(--line);
}
</style>
