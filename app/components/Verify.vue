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
const accessNote =
  'Connecting saves your encrypted key in this browser. Anyone using it while you’re signed in can view Sync data. Choose Lock Sync data in your account menu to remove the key.'
const profileHelp = ref(false)
const visible = ref(false)
const copyFeedback = ref('')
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
    copyFeedback.value = 'Key copied. Paste it into your password manager.'
  } catch {
    if (signal.aborted) return
    field.focus()
    field.select()
    copyFeedback.value = 'Copy the selected key manually.'
  }
  clearTimeout(copying)
  copying = setTimeout(() => {
    copyFeedback.value = ''
  }, 6000)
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
      ? 'Keep Firefox open and check its Sync settings.'
      : 'Firefox accepted your sign-in. Keep Firefox open. Overview will open when syncing starts.'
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
  <div class="af-setup" :class="{ 'new-key': !linked && !pending && !mismatch }">
    <p class="af-kicker"><img src="/mark.svg" width="36" height="36" alt="" /> Firefox setup</p>
    <div id="connect-controls" :data-account-binding="binding">
      <h1>
        {{
          pending
            ? 'Connecting Firefox…'
            : linked || mismatch
              ? 'Welcome back'
              : 'Save your recovery key'
        }}
      </h1>
      <p v-if="linked || pending || mismatch" class="identity">
        Signed in as <strong>{{ username }}</strong>
      </p>
      <div class="af-panel">
        <template v-if="!pending && !mismatch">
          <p v-if="linked" class="af-note">{{ accessNote }}</p>
          <p v-if="reset">
            Sync was reset. Your old key won’t unlock the new Sync data. Save this key separately.
          </p>
          <template v-if="linked">
            <p>Unlock this device to connect Firefox to your synced data.</p>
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
              <template v-if="!linked">
                <p v-if="!reset" class="af-note">
                  <strong>Already connected Firefox?</strong> Stop and check the server address and
                  Atmosphere account. Keep your original key.
                </p>
                <p>
                  To unlock Sync on other devices, save your handle as the
                  <strong>username</strong> and this key as the <strong>password</strong> in your
                  password manager.
                </p>
              </template>
              <label for="username">{{ linked ? 'Atmosphere account' : 'Signed in as' }}</label>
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
              <button v-if="!linked" type="button" class="af-action copy-key" @click="copy">
                Copy key
              </button>
              <p v-if="!linked" role="status">{{ copyFeedback }}</p>
              <div class="af-row">
                <button v-if="linked" type="button" class="af-small" @click="copy">Copy key</button>
                <button type="button" class="af-small" @click="visible = !visible">
                  {{ visible ? 'Hide key' : 'Show key' }}
                </button>
                <button
                  v-if="!linked"
                  type="button"
                  class="af-small"
                  id="download-backup"
                  aria-describedby="download-warning"
                  @click="download"
                >
                  Download key
                </button>
              </div>
              <p v-if="linked" role="status">{{ copyFeedback }}</p>
              <p v-if="!linked" id="download-warning">
                The downloaded file is unencrypted. Keep it private.
              </p>
              <KeyFile
                :field="recovery"
                :disabled="busy"
                :get-generated="linked ? undefined : getGenerated"
                @input="fileInput"
              />
              <div v-if="!linked" id="af-generated">
                <p class="af-note">{{ accessNote }}</p>
                <p class="af-note" id="lost-key">
                  If you lose this key, neither we nor your Atmosphere provider can recover it.
                </p>
                <label
                  ><input
                    id="key-saved"
                    aria-describedby="lost-key"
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
            </form>
          </component>
        </template>
        <details v-if="!pending && (linked || mismatch)">
          <summary>Forgot your recovery key?</summary>
          <p>
            Keep working devices signed in. Check that the server address and Atmosphere account
            match the ones you used to set up Sync.
          </p>
          <p>
            Look for AT Fire Sync in your password manager or search your downloads for an
            <strong>at-fire-sync-recovery-key</strong> .txt file.
          </p>
          <p>
            If you changed servers, a passkey from the previous host won’t unlock Sync here. On the
            original server, try <strong>Account → Security → Passkeys &amp; recovery</strong>
            with a passkey or a recent unlock to view your key.
          </p>
        </details>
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
        <p v-if="pending" id="view-account"><a href="/settings">Open Overview →</a></p>
      </div>
    </div>
    <noscript>Turn on JavaScript to connect Firefox.</noscript>
    <p><a href="/setup" target="_blank" rel="noopener noreferrer">Setup guide ↗</a></p>
  </div>
</template>
<style scoped>
.af-setup {
  max-width: 39rem;
}
.af-kicker {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}
.af-setup h1 {
  font-size: clamp(2.15rem, 5vw, 3rem);
  margin-bottom: 0.5rem;
}
.identity,
#download-warning {
  color: var(--muted);
}
.identity strong {
  color: var(--ink);
}
#download-warning {
  font-size: 0.9rem;
  margin-bottom: 0;
}
.af-row {
  justify-content: flex-start;
}
.copy-key {
  width: 100%;
}
.new-key .af-note {
  margin-block: 1rem;
}
.new-key #af-generated {
  border-top: 1px solid var(--line);
  margin-top: 1.25rem;
}
@media (max-width: 32rem) {
  .new-key {
    margin-top: 1rem;
    line-height: 1.4;
  }
  .new-key .af-kicker {
    margin-block: 0 0.5rem;
  }
  .new-key .af-kicker img {
    display: none;
  }
  .new-key h1 {
    font-size: clamp(1.6rem, 7.6vw, 2.15rem);
  }
  .new-key .af-panel {
    padding: 1rem;
  }
  .new-key .af-note {
    padding: 0.6rem 0.75rem;
  }
  .new-key input:not([type='checkbox']) {
    padding: 0.6rem;
    margin-block: 0.3rem 0.65rem;
  }
  .new-key .af-row {
    margin-top: 0.75rem;
  }
}
#key-form > p:first-child {
  margin-top: 0;
}
#use-local-key {
  margin: 0 0.5rem 0.5rem 0;
}
.af-note {
  font-size: 0.95rem;
  padding: 0.75rem 1rem;
  background: var(--paper);
  border-left: 3px solid var(--action-primary);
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
