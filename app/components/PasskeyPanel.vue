<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onBeforeUnmount } from 'vue'
import { post, saveKey } from '../../src/client/form.js'
import { supported } from '../../src/client/passkey.js'
import { recalled } from '../../src/client/session.js'
import {
  message,
  validateKey,
  unlockKey,
  type Account,
  type Entry,
  type Change,
} from '../../src/client/verify.ts'
import PasskeyEditor from './keys/PasskeyEditor.vue'

const props = defineProps<{ checksum: string }>()
const emit = defineEmits<{ clearBackup: [] }>()
const account = shallowRef<Account | null>(null)
const available = ref(false)
const failed = ref(false)
const remembered = ref(false)
const busy = ref(false)
const result = ref('')
const keyResult = ref('')
const visible = ref(false)
const change = shallowRef<Change | null>(null)
const preview = ref<HTMLElement | null>(null)
let expiry: ReturnType<typeof setTimeout> | undefined
let generation = 0
const count = computed(() => account.value?.entries.length ?? 0)
const info = computed(() => {
  if (failed.value) return 'Couldn’t load your passkeys. Try again or sign in again.'
  if (!account.value) return 'Checking your Space…'
  let text = count.value
    ? `${count.value} of 10 saved for ${location.host}.`
    : 'No passkeys saved for this site yet.'
  if (count.value >= 10) text += ' Remove one to add another.'
  if (!available.value)
    text += ' Passkey encryption is unavailable in this browser. Use your saved recovery key.'
  return text
})
function hideKey() {
  generation++
  keyResult.value = ''
  clearTimeout(expiry)
  if (preview.value) preview.value.textContent = ''
  visible.value = false
}
function download() {
  if (preview.value?.textContent) saveKey(preview.value.textContent)
}
function visibility() {
  if (document.hidden) hideKey()
}
onMounted(() => {
  window.addEventListener('pagehide', hideKey)
  document.addEventListener('visibilitychange', visibility)
  void refresh()
})
onBeforeUnmount(() => {
  hideKey()
  window.removeEventListener('pagehide', hideKey)
  document.removeEventListener('visibilitychange', visibility)
})
async function refresh() {
  account.value = null
  failed.value = false
  available.value = false
  remembered.value = false
  const passkeys = Promise.all([post('/passkey/load', {}), supported()]).catch(() => null)
  try {
    const value = await recalled()
    if (value) {
      await validateKey(value, props.checksum)
      remembered.value = true
    }
  } catch {
    // An expired or mismatched cached key must not block passkey management.
  }
  const response = await passkeys
  if (response && Array.isArray(response[0]?.entries)) {
    account.value = response[0]
    available.value = response[1]
  } else failed.value = true
}
async function sessionValue() {
  const value = await recalled()
  if (!value) {
    remembered.value = false
    throw Error('Your recovery key is locked again. Reload the page to see your options.')
  }
  return value
}
async function checkPasskey(entry?: Entry) {
  if (busy.value) return
  hideKey()
  const current = generation
  const status = entry ? result : keyResult
  busy.value = true
  status.value = entry || !remembered.value ? 'Waiting for your passkey…' : 'Opening your key…'
  try {
    const value =
      !entry && remembered.value ? await sessionValue() : await unlockKey(account.value!, entry)
    await validateKey(value, props.checksum)
    if (!entry && current !== generation) return
    await post('/passkey/check', {})
    status.value = entry ? `“${entry.name}” unlocks the correct Sync key.` : ''
    if (!entry && current === generation && !document.hidden && preview.value) {
      preview.value.textContent = value
      visible.value = true
      expiry = setTimeout(hideKey, 60000)
    }
  } catch (error) {
    if (entry || current === generation) status.value = message(error)
  } finally {
    busy.value = false
  }
}
function edit(request: { action: 'Add' } | { action: 'Rename' | 'Remove'; entry: Entry }) {
  hideKey()
  emit('clearBackup')
  result.value = ''
  const last = request.action === 'Remove' && count.value === 1
  const cached = request.action === 'Add' && remembered.value
  change.value = {
    ...request,
    last,
    cached,
    manual: !cached && (last || !available.value || !count.value),
  }
}
function close(notice = '') {
  change.value = null
  result.value = notice
}
async function save(action: Change['action'], data: object) {
  close('Saving changes…')
  busy.value = true
  try {
    await post(`/passkey/${action === 'Add' ? 'save' : action.toLowerCase()}`, data)
    result.value =
      action === 'Add'
        ? 'Passkey saved. Test it before signing out.'
        : action === 'Rename'
          ? 'Passkey renamed.'
          : 'Encrypted backup removed.'
  } catch (error) {
    result.value = `Couldn’t confirm the change. ${message(error)}`
  }
  await refresh()
  busy.value = false
}
</script>
<template>
  <section>
    <details id="recovery-options" :hidden="!remembered && (!available || !count)">
      <summary>
        {{ remembered ? 'Recover your key in this browser' : 'Recover your key with a passkey' }}
      </summary>
      <div id="key-access">
        <p id="key-help">
          {{
            remembered
              ? 'You still have temporary access. Save a private copy before access ends.'
              : 'Use a passkey to view or download your recovery key. Keep it private.'
          }}
        </p>
        <button
          type="button"
          id="reveal-key"
          :hidden="visible"
          :disabled="busy"
          @click="checkPasskey()"
        >
          Show recovery key
        </button>
        <div id="key-preview" :hidden="!visible">
          <code ref="preview" id="revealed-key"></code>
          <p>Hidden automatically after 60 seconds. The downloaded file is not encrypted.</p>
          <button type="button" id="download-key" @click="download">Download key</button>
          <button type="button" id="hide-key" @click="hideKey">Hide key</button>
        </div>
        <p id="key-result" role="status">{{ keyResult }}</p>
      </div>
    </details>
    <slot />
  </section>
  <section>
    <h2>Passkeys</h2>
    <p>
      Add a passkey to unlock Sync without typing your recovery key. Your browser saves an encrypted
      copy of the key in your Space. Keep the original as a backup.
    </p>
    <p id="passkey-info" role="status">{{ info }}</p>
    <fieldset id="passkey-controls" :disabled="busy">
      <ul id="passkey-list">
        <li v-for="(entry, index) in account?.entries" :key="entry.envelope.id">
          <bdi>{{ entry.name }}</bdi>
          <button
            v-if="available"
            type="button"
            :id="`test-passkey-${index}`"
            :aria-label="`Test ${entry.name}`"
            @click="checkPasskey(entry)"
          >
            Test
          </button>
          <button
            type="button"
            :id="`rename-passkey-${index}`"
            :aria-label="`Rename ${entry.name}`"
            @click="edit({ action: 'Rename', entry })"
          >
            Rename
          </button>
          <button
            type="button"
            :id="`remove-passkey-${index}`"
            :aria-label="`Remove ${entry.name}`"
            @click="edit({ action: 'Remove', entry })"
          >
            Remove
          </button>
        </li>
      </ul>
      <button
        type="button"
        id="add-passkey"
        :hidden="!available || count >= 10"
        @click="edit({ action: 'Add' })"
      >
        Add passkey
      </button>
      <button type="button" id="retry-passkeys" :hidden="!failed" @click="refresh">
        Try again
      </button>
    </fieldset>
    <p id="passkey-result" role="status">{{ result }}</p>
  </section>
  <PasskeyEditor
    v-if="change && account"
    :change="change"
    :account="account"
    :checksum="checksum"
    :session-value="sessionValue"
    @close="close"
    @save="save"
  />
</template>
<style scoped>
section {
  margin-top: 1rem;
}
details {
  border-bottom: 1px solid var(--line);
  margin-bottom: 1.25rem;
  padding-bottom: 0.75rem;
}
summary {
  color: var(--accent);
  cursor: pointer;
  font-weight: 650;
  padding-block: 0.6rem;
}
li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  border-top: 1px solid var(--line);
  gap: 0.4rem;
  padding-block: 0.65rem;
}
bdi {
  flex: 1;
  font-weight: 600;
}
#passkey-list button {
  margin: 0;
  padding-inline: 0.55rem;
  background: transparent;
  border-color: transparent;
}
[id^='remove-passkey-']:not([hidden]) {
  color: var(--error);
}
#reveal-key {
  color: var(--inverse);
  background: var(--accent);
}
#revealed-key {
  display: block;
  padding: 1rem;
  background: var(--soft);
  border-radius: 0.6rem;
  user-select: all;
}
@media (max-width: 560px) {
  bdi {
    flex-basis: 100%;
  }
}
</style>
