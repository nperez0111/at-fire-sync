<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { register, wrap } from '../../../src/client/passkey.js'
import {
  message,
  validateKey,
  unlockKey,
  type Account,
  type Change,
} from '../../../src/client/verify.ts'

const props = defineProps<{
  account: Account
  change: Change
  checksum: string
  sessionValue: () => Promise<string>
}>()
const emit = defineEmits<{
  close: [notice?: string]
  save: [action: Change['action'], data: object]
}>()
const { action, entry, manual, cached, last } = props.change
const { did, entries } = props.account
const removing = action === 'Remove'
const editor = ref<HTMLDialogElement | null>(null)
const name = ref<HTMLInputElement | null>(null)
const auth = ref<HTMLInputElement | null>(null)
const details = ref<HTMLDetailsElement | null>(null)
const submit = ref<HTMLButtonElement | null>(null)
const busy = ref(false)
const feedback = ref('')
const step = ref<'verify' | 'create' | 'confirm'>('verify')
let active = true
let inputTimer: ReturnType<typeof setTimeout> | undefined
let expiry: ReturnType<typeof setTimeout> | undefined
// Never put the unwrapped key in reactive or serialized state.
let pending:
  | {
      value: string
      binding: Awaited<ReturnType<typeof validateKey>>
      registration?: Awaited<ReturnType<typeof register>>
    }
  | undefined
function edited() {
  clearTimeout(inputTimer)
  inputTimer = setTimeout(() => {
    if (auth.value) auth.value.value = ''
  }, 120000)
}
function clear() {
  active = false
  clearTimeout(inputTimer)
  clearTimeout(expiry)
  pending = undefined
  if (auth.value) auth.value.value = ''
  editor.value?.close()
}
function cancel() {
  clear()
  emit('close')
}
onMounted(() => {
  if (name.value) name.value.value = entry?.name ?? ''
  editor.value?.showModal()
  if (removing && manual) auth.value?.focus()
  else if (removing) submit.value?.focus()
  else name.value?.select()
  window.addEventListener('pagehide', cancel)
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', cancel)
  clear()
})
async function prepare() {
  const label = name.value?.value.trim() ?? ''
  if (!removing) {
    if (!label || label.length > 48 || /[\p{Cc}\p{Cf}]/u.test(label))
      throw Error('Enter a name with 1 to 48 visible characters.')
    if (
      entries.some((other) => other !== entry && other.name.toLowerCase() === label.toLowerCase())
    )
      throw Error('That name is already in use. Choose another.')
  }
  // Start each credential prompt directly from its own submit gesture.
  if (pending) {
    if (pending.registration) {
      const { binding, value, registration } = pending
      const envelope = await wrap(did, registration, value)
      return { did, ...binding, name: label, envelope }
    }
    const registration = await register(did, entries)
    if (!active) return
    pending.registration = registration
    step.value = 'confirm'
    feedback.value = 'Use the new passkey to finish saving your backup.'
    return
  }
  const input = details.value?.open ? auth.value?.value.trim() : ''
  if (auth.value) auth.value.value = ''
  const value = cached
    ? await props.sessionValue()
    : input || (manual ? '' : await unlockKey(props.account))
  if (!active) return
  const binding = await validateKey(value, props.checksum)
  if (!active) return
  if (action === 'Rename') return { did, ...binding, id: entry.envelope.id, name: label }
  if (action === 'Remove') {
    if (
      !confirm(
        last
          ? 'Remove your last passkey backup? You’ll need your saved recovery key to connect another device.'
          : `Remove the encrypted backup for “${entry.name}”?`,
      )
    )
      return
    return { did, ...binding, id: entry.envelope.id, confirmLast: last }
  }
  pending = { binding, value }
  expiry = setTimeout(() => {
    clear()
    emit('close', 'For your security, the change expired. Please start again.')
  }, 120000)
  step.value = 'create'
  feedback.value = 'Key verified. Choose where to store your new passkey.'
}
async function commit() {
  if (!active || busy.value) return
  busy.value = true
  feedback.value = ''
  try {
    const data = await prepare()
    if (!data || !active) return
    clear()
    emit('save', action, data)
  } catch (error) {
    if (active) feedback.value = message(error)
  } finally {
    if (active) busy.value = false
  }
}
</script>
<template>
  <dialog ref="editor" id="passkey-editor" aria-labelledby="editor-title" @cancel.prevent="cancel">
    <h2 id="editor-title">{{ entry ? `${action} “${entry.name}”` : 'Add passkey' }}</h2>
    <p id="editor-info">
      <template v-if="last"
        >This is your last passkey. Re-enter your saved recovery key to keep access to Sync.
      </template>
      {{
        removing
          ? 'Removing the encrypted backup won’t delete the passkey from your password manager.'
          : action === 'Add'
            ? 'Choose a unique name. You’ll create a passkey, then use it to encrypt a copy of your recovery key.'
            : 'Only the name shown on this site will change.'
      }}
    </p>
    <form id="passkey-form" autocomplete="off" @submit.prevent="commit">
      <fieldset id="editor-fields" :disabled="busy">
        <div id="name-field" :hidden="removing">
          <label for="passkey-name">Passkey name</label>
          <input
            ref="name"
            id="passkey-name"
            placeholder="e.g. Personal laptop"
            maxlength="48"
            :readonly="step !== 'verify'"
          />
        </div>
        <details ref="details" id="auth-field" :hidden="cached || step !== 'verify'" :open="manual">
          <summary :hidden="manual">Use a recovery key instead</summary>
          <label for="passkey-key">Recovery key</label>
          <input
            ref="auth"
            id="passkey-key"
            type="password"
            autocomplete="off"
            spellcheck="false"
            autocapitalize="off"
            @input="edited"
          />
        </details>
        <p id="editor-result" role="status">{{ feedback }}</p>
        <button ref="submit" type="submit" id="save-passkey" :class="{ danger: removing }">
          {{
            removing
              ? 'Remove backup'
              : action === 'Rename'
                ? 'Save name'
                : step === 'verify'
                  ? 'Continue'
                  : step === 'create'
                    ? 'Create passkey'
                    : 'Confirm passkey and save'
          }}
        </button>
        <button type="button" id="cancel-passkey" @click="cancel">Cancel</button>
      </fieldset>
    </form>
  </dialog>
</template>
<style scoped>
dialog {
  width: min(92%, 28rem);
  margin: auto;
}
dialog::backdrop {
  background: #10173399;
}
#save-passkey.danger {
  color: var(--error);
}
#save-passkey:not(.danger) {
  color: var(--inverse);
  background: var(--accent);
}
</style>
