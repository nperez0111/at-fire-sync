<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onBeforeUnmount } from 'vue'
import { post, saveKey, KeyMismatch } from '../../src/client/form.js'
import { setupKey, recalled } from '../../src/client/session.js'
import { supported } from '../../src/client/passkey.js'
import { connectFirefox, newKey, watchSync } from '../../src/client/signin.ts'
import { unlockKey, type Account } from '../../src/client/verify.ts'
import KeyFile from './keys/KeyFile.vue'

const props = defineProps<{
  username: string
  linked: boolean
  reset: boolean
  binding: string
  draftKey?: string
}>()
const recovery = ref<HTMLInputElement | null>(null)
const controller = new AbortController()
const { signal } = controller
let generated: string | undefined
let copying: ReturnType<typeof setTimeout> | undefined
const backup = shallowRef<Account | false | null>(null)
const local = ref(false)
const status = ref('')
const phase = ref(props.linked ? 'ready' : 'loading')
const saved = ref(false)
const profileHelp = ref(false)
const visible = ref(false)
const copyLabel = ref('Copy key')
const busy = computed(() => phase.value === 'busy')
const pending = computed(() => phase.value === 'pending')
const mismatch = computed(() => phase.value === 'mismatch')
function clear() {
  generated = undefined
  if (recovery.value) recovery.value.value = ''
  clearTimeout(copying)
}
function leave() {
  controller.abort()
  clear()
}
onMounted(() => {
  window.addEventListener('pagehide', leave)
  if (props.linked) {
    void recalled().then((value) => {
      if (!signal.aborted && value) local.value = true
    })
    Promise.all([supported(), post('/passkey/load', {})])
      .then(([available, account]) => {
        if (!signal.aborted) backup.value = available && account.entries.length ? account : false
      })
      .catch(() => {
        if (!signal.aborted) backup.value = false
      })
  } else {
    void setupKey(props.draftKey, newKey).then(({ value, note }) => {
      if (signal.aborted || !recovery.value) return
      generated = recovery.value.value = value
      status.value = note
      phase.value = 'ready'
    })
  }
})
onBeforeUnmount(() => {
  leave()
  window.removeEventListener('pagehide', leave)
})
// Password managers can overwrite a generated password without firing input.
function checkGenerated() {
  if (props.linked) return true
  if (!generated || !recovery.value) return false
  if (recovery.value.value === generated) return true
  recovery.value.value = generated
  saved.value = false
  status.value = 'Save this key exactly as shown. A different password won’t work.'
  return false
}
function confirmSaved(event: Event) {
  const box = event.currentTarget as HTMLInputElement
  if (!checkGenerated()) box.checked = false
  saved.value = box.checked
}
function getGenerated() {
  return generated
}
function download() {
  if (generated) saveKey(generated)
}
function fileInput() {
  visible.value = false
  saved.value = false
  checkGenerated()
}
async function copy() {
  const field = recovery.value
  if (!field || !checkGenerated() || !field.value.trim()) return field?.focus()
  try {
    await navigator.clipboard.writeText(field.value.trim())
    if (signal.aborted) return
    copyLabel.value = 'Copied ✓'
  } catch {
    if (signal.aborted) return
    field.focus()
    field.select()
    copyLabel.value = 'Copy selected text'
  }
  clearTimeout(copying)
  copying = setTimeout(() => {
    copyLabel.value = 'Copy key'
  }, 2500)
}
async function submit(method?: 'local' | 'passkey') {
  if (
    signal.aborted ||
    busy.value ||
    pending.value ||
    mismatch.value ||
    !checkGenerated() ||
    (!props.linked && !saved.value)
  )
    return
  phase.value = 'busy'
  profileHelp.value = false
  status.value = ''
  try {
    const value =
      method === 'local'
        ? await recalled()
        : method === 'passkey' && backup.value
          ? await unlockKey(backup.value)
          : (generated ?? recovery.value?.value.trim())
    if (signal.aborted) return
    if (!value || !/^\d{13}-[\w-]{86}$/.test(value)) {
      if (method === 'local') {
        local.value = false
        throw Error('The temporary unlock ended. Use your saved key or a passkey.')
      }
      recovery.value?.focus()
    }
    const mobile = await connectFirefox(
      value ?? '',
      (show) => {
        profileHelp.value = show
        status.value = show ? 'Check Firefox for a profile confirmation.' : ''
      },
      signal,
    )
    if (signal.aborted) return
    clear()
    phase.value = 'pending'
    status.value = mobile
      ? 'Your account will open when Firefox starts syncing.'
      : 'Firefox accepted your sign-in. Your account will open when syncing starts.'
    void watchSync(signal, (text) => {
      status.value = text
    })
  } catch (error) {
    if (signal.aborted) return
    if (!props.linked && error instanceof KeyMismatch) {
      clear()
      phase.value = 'mismatch'
      status.value =
        'This account already has a different key. Use the one saved when Sync was first connected.'
      return
    }
    phase.value = 'retry'
    status.value = error instanceof Error ? error.message : 'Couldn’t connect to Firefox.'
  }
}
</script>
<template>
  <div class="af-setup">
    <p class="af-kicker">AT Fire Sync / Account</p>
    <div id="connect-controls" :data-account-binding="binding">
      <h1>
        {{ linked ? 'Connect Firefox' : pending ? 'Connecting Firefox' : 'Save your recovery key' }}
      </h1>
      <div class="af-panel">
        <p v-if="reset">Sync has been reset. Replace your old key with this one.</p>
        <template v-if="!pending && !mismatch">
          <template v-if="linked">
            <button
              type="button"
              class="af-action"
              id="use-local-key"
              :hidden="!local"
              :disabled="busy"
              @click="submit('local')"
            >
              Use the key unlocked in this browser
            </button>
            <button
              type="button"
              class="af-action"
              id="unlock-passkey"
              :hidden="!backup"
              :disabled="busy"
              @click="submit('passkey')"
            >
              Unlock with passkey
            </button>
          </template>
          <component
            :is="linked ? 'details' : 'div'"
            :id="linked ? 'manual-key' : undefined"
            :open="backup === false"
          >
            <summary v-if="linked">
              {{ backup === false ? 'Use your recovery key' : 'Use your recovery key instead' }}
            </summary>
            <form
              id="key-form"
              method="post"
              :hidden="phase === 'loading'"
              @submit.prevent="submit()"
            >
              <p v-if="!linked">
                This key unlocks your synced data on other devices. Save it as the password for AT
                Fire Sync in your password manager, or download a copy.
              </p>
              <label for="username">Atmosphere account</label>
              <input
                id="username"
                name="username"
                autocomplete="username"
                :value="username"
                readonly
              />
              <label for="recovery">Sync recovery key</label>
              <input
                ref="recovery"
                id="recovery"
                :type="visible ? 'text' : 'password'"
                required
                :autocomplete="linked ? 'current-password' : 'new-password'"
                :placeholder="linked ? 'Autofill or paste your saved key' : ''"
                :readonly="busy"
                @input="checkGenerated"
              />
              <div class="af-row">
                <button type="button" class="af-small" @click="visible = !visible">
                  {{ visible ? 'Hide key' : 'Show key' }}
                </button>
                <button type="button" class="af-small" aria-live="polite" @click="copy">
                  {{ copyLabel }}
                </button>
                <button
                  v-if="!linked"
                  type="button"
                  class="af-small"
                  id="download-backup"
                  @click="download"
                >
                  Download key
                </button>
              </div>
              <KeyFile
                :field="recovery"
                :disabled="busy"
                :get-generated="linked ? undefined : getGenerated"
                @input="fileInput"
              />
              <div v-if="!linked" id="af-generated">
                <p class="af-note">
                  Keep your key private. The downloaded file isn’t encrypted. We can’t recover a
                  lost key for you.
                </p>
                <label
                  ><input
                    id="key-saved"
                    type="checkbox"
                    required
                    autocomplete="off"
                    :checked="saved"
                    @change="confirmSaved"
                  />
                  I’ve saved my recovery key.</label
                >
              </div>
              <p>
                <button
                  type="submit"
                  class="af-action"
                  id="key-submit"
                  :disabled="busy || (!linked && !saved)"
                >
                  {{
                    busy
                      ? 'Waiting for Firefox…'
                      : phase === 'retry'
                        ? 'Try again'
                        : 'Connect this profile'
                  }}
                </button>
              </p>
              <p v-if="linked"><a href="/reset">Forgot your recovery key?</a></p>
            </form>
          </component>
        </template>
        <output aria-live="polite" :data-pending="pending ? 'true' : undefined">{{
          status
        }}</output>
        <p v-if="mismatch" id="use-existing">
          <a href="/connect">Continue with your existing recovery key</a>
        </p>
        <p v-if="profileHelp" id="profile-help">
          <a href="/setup#profile-limit" target="_blank" rel="noopener noreferrer"
            >Seeing “Account limit reached for this profile”? ↗</a
          >
        </p>
        <p v-if="pending" id="view-account"><a href="/settings">View account &amp; devices →</a></p>
      </div>
    </div>
    <noscript>Turn on JavaScript to connect Firefox.</noscript>
    <p><a href="/setup" target="_blank" rel="noopener noreferrer">Setup guide ↗</a></p>
  </div>
</template>
<style scoped>
.af-note {
  font-size: 0.95rem;
  padding: 0.75rem 1rem;
  background: var(--paper);
  border-left: 3px solid #ff985c;
  margin: 1.4rem 0;
}
output[data-pending] {
  color: inherit;
}
#af-generated label {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  margin-top: 1rem;
  cursor: pointer;
}
#key-saved {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0;
  accent-color: var(--af-accent);
}
</style>
