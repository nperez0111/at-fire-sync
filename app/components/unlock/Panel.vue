<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { LibraryAccount } from '../../../src/client/library-trust'
import type { PreparedUnlock } from '../../../src/client/library-unlock'
import { useLibraryUnlock } from '../../composables/useLibraryUnlock'
import type { LibraryPreview } from '../../../src/client/library/unlock'
import { useBrowserTrust } from '../../composables/useBrowserTrust'
import KeyEntry from '../KeyEntry.vue'
import FlightSignal from './FlightSignal.vue'

const props = defineProps<{
  account: LibraryAccount
  title: string
  collection?: string
  preview?: LibraryPreview
  open: (prepared: PreparedUnlock, signal: AbortSignal) => Promise<void>
}>()
const emit = defineEmits<{ lock: [] }>()
const backup = ref<InstanceType<typeof KeyEntry>>()
const resume = ref<HTMLButtonElement>()
const passkeyButton = ref<HTMLButtonElement>()
const usingKey = ref(false)
const destination = computed(() => {
  if (props.title === 'History') return 'Browse and search your synced Firefox history.'
  if (props.title === 'Passwords') return 'Browse and edit your saved Firefox logins.'
  if (props.title === 'Devices') return 'Browse the devices saved in your Space.'
  if (props.collection) return `Inspect records in your ${props.collection} collection.`
  if (props.title === 'Zen Spaces') return 'Browse your synced Zen spaces and live tabs.'
  if (props.title === 'Bookmarks') return 'Browse and edit your synced Firefox bookmarks.'
  return 'Inspect your synced Firefox records.'
})
const browser = useBrowserTrust(() => props.account)
const { trust, pending } = browser
const saved = computed(() => trust.value === 'automatic')
const storageUnavailable = computed(() => trust.value === 'unavailable')
const {
  ready,
  previewing,
  trusted,
  busy: opening,
  canTrust,
  passkey,
  status,
  entryRevision,
  start,
  switchView,
  invalidate,
} = useLibraryUnlock(props, browser, () => {
  usingKey.value = false
  backup.value?.clear()
  emit('lock')
})
const busy = computed(() => opening.value || !!pending.value)
// Only an explicit submission has an existing form to preserve. The initial
// saved-key check starts busy on the server, before any status is available.
const submitting = ref(false)
watch(
  opening,
  (active) => {
    if (!active) submitting.value = false
  },
  { flush: 'sync' },
)
const feedback = computed(() => {
  if (!opening.value || submitting.value) return status.value
  if (!status.value || trust.value === 'checking') return 'Checking saved access…'
  if (!saved.value && status.value !== 'Opening…') return status.value
  if (!props.collection && props.title === 'Bookmarks') return 'Opening bookmarks…'
  if (!props.collection && props.title === 'Zen Spaces') return 'Opening Zen Spaces…'
  if (props.title === 'History') return 'Opening history…'
  if (props.title === 'Passwords') return 'Opening passwords…'
  if (props.title === 'Devices') return 'Opening devices…'
  return 'Opening records…'
})

function submit(method: 'manual' | 'auto' | 'passkey') {
  if (busy.value) return
  const value = backup.value?.take()
  submitting.value = true
  void start(method, method === 'manual' ? value : '')
}
// Shell and Panel share the same operation. Wait for the entry controls to
// be enabled, and don't move focus if the user has already moved elsewhere.
watch(
  pending,
  (action, previous) => {
    if (action || !previous || document.activeElement !== document.body) return
    const target = resume.value ?? passkeyButton.value ?? backup.value
    target?.focus()
  },
  { flush: 'post' },
)
const close = () => browser.lock()
defineExpose({ lock: close, invalidate, switchView, previewing })
</script>

<template>
  <slot v-if="ready || previewing" :trusted="trusted" :previewing="previewing" />
  <section
    v-else
    id="entry"
    :key="entryRevision"
    :class="{ opening }"
    :data-account-binding="account.binding"
    aria-labelledby="gate-title"
  >
    <h1 v-if="opening" id="gate-title" class="sr-only">{{ title }}</h1>
    <header v-else class="intro">
      <h1 id="gate-title">{{ title }}</h1>
      <p class="destination">{{ destination }}</p>
    </header>
    <p v-if="storageUnavailable && !opening" class="notice" role="status">
      This browser can’t save your key. You’ll need it again after reloading.
    </p>
    <div v-if="feedback && (opening || !saved)" :class="{ loading: opening }">
      <div :class="{ signal: opening, automatic: opening && !submitting }">
        <FlightSignal v-if="opening" />
        <p :class="{ notice: !opening }" role="status">{{ feedback }}</p>
      </div>
      <button v-if="opening && status" type="button" @click="close">Cancel</button>
    </div>
    <div v-if="!opening || submitting" class="credentials" :hidden="opening">
      <div v-if="saved" class="retry" :class="{ notice: feedback && !opening }">
        <p v-if="feedback && !opening" id="retry-message" role="status">{{ feedback }}</p>
        <button
          ref="resume"
          class="primary"
          type="button"
          :aria-describedby="feedback && !opening ? 'retry-message' : undefined"
          :disabled="busy"
          @click="submit('auto')"
        >
          Try again
        </button>
      </div>
      <div v-else class="methods">
        <button
          v-if="passkey"
          ref="passkeyButton"
          id="passkey"
          class="primary"
          type="button"
          :disabled="busy"
          @click="submit('passkey')"
        >
          Continue with passkey
        </button>
        <details class="key" :open="!passkey || usingKey">
          <summary :hidden="!passkey">Use a recovery key instead</summary>
          <div class="fields" @focusin="usingKey = true">
            <KeyEntry
              ref="backup"
              label="Recovery key"
              placeholder="Paste your recovery key"
              :disabled="busy"
              @submit="submit('manual')"
            />
            <button
              id="unlock"
              :class="{ primary: !passkey }"
              type="button"
              :disabled="busy"
              @click="submit('manual')"
            >
              Continue
            </button>
          </div>
        </details>
        <small v-if="canTrust">
          This browser saves an encrypted copy of your key. Anyone using it while you’re signed in
          can view your data. Choose <strong>Lock Sync data</strong> in your account menu to remove
          it.
        </small>
      </div>
    </div>
  </section>
</template>

<style scoped>
.credentials:not([hidden]) {
  display: contents;
}
#entry,
.methods {
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr);
}
#entry {
  box-sizing: border-box;
  width: min(94%, 510px);
  margin: 4vh auto;
  padding: clamp(20px, 4vw, 36px);
  border: 1px solid var(--border);
  border-radius: 22px;
  background: var(--paper);
  font: 16px/1.45 var(--sans);
}
#entry.opening {
  border: 0;
  background: transparent;
  padding-block: 0;
}
.intro {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px 14px;
  align-items: center;
  overflow-wrap: anywhere;
}
.intro::after {
  content: '';
  grid-area: 1 / 2 / 3;
  width: clamp(66px, 18vw, 96px);
  aspect-ratio: 3 / 2;
  background: url('/illustrations/locked-web.svg') center / contain no-repeat;
}
.retry {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  border-radius: 0 12px 12px 0;
}
.retry p {
  flex: 1 1 15rem;
  margin: 0;
}
.retry button {
  width: auto;
  padding-inline: 18px;
}
.loading {
  display: grid;
  /* Reserve Cancel's row before the saved-key check becomes cancellable. */
  grid-template-rows: minmax(88px, auto) minmax(44px, auto);
  justify-items: center;
  gap: 8px;
}
.signal {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  text-align: center;
}
.signal p {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.loading button {
  width: auto;
}
@media (prefers-reduced-motion: no-preference) {
  .signal.automatic {
    animation: reveal-signal 140ms ease-out 180ms backwards;
  }
  @keyframes reveal-signal {
    from {
      opacity: 0;
    }
  }
}
h1 {
  font-size: clamp(30px, 3.6vw, 40px);
}
.destination {
  color: var(--muted);
}
.intro h1,
.destination {
  margin: 0;
}
@media (max-width: 480px) {
  .intro::after {
    grid-row: 1;
  }
  .destination {
    grid-column: 1 / -1;
  }
}
@media (max-height: 620px) {
  #entry {
    margin-block: 10px;
    padding-block: 16px;
  }
  #entry,
  .methods {
    gap: 12px;
  }
  .intro {
    grid-template-columns: minmax(0, 1fr);
  }
  .intro::after {
    display: none;
  }
}
summary {
  cursor: pointer;
  color: var(--accent);
  font-weight: 620;
  font-size: 15px;
}
.notice {
  border-left: 3px solid var(--accent);
  padding: 8px 12px;
  background: var(--panel);
  overflow-wrap: anywhere;
}
.key > summary {
  padding-block: 10px;
}
.key[open] > summary {
  margin-bottom: 8px;
}
.fields button {
  margin-top: 16px;
}
.key {
  min-width: 0;
}
.fields :deep(div) {
  margin-top: 14px;
}
#entry :deep(label),
button {
  font-weight: 620;
  font-size: 15px;
}
#entry :deep(small) {
  display: block;
  color: var(--muted);
  font: 14px/1.45 var(--sans);
  margin-top: 4px;
}
.key :deep(input),
button {
  width: 100%;
  min-height: 44px;
  border-radius: 10px;
  padding: 9px 14px;
  color: inherit;
  background: var(--field);
  border: 1px solid var(--border);
  font-family: inherit;
}
.key :deep(input) {
  margin-top: 6px;
  font-size: 16px;
  min-width: 0;
}
.key :deep(input[type='file']) {
  padding: 8px;
  font-size: 14px;
}
button {
  cursor: pointer;
}
button:disabled {
  opacity: 0.65;
  cursor: default;
}
button.primary {
  border: 0;
  border-radius: 100px;
  background: var(--action-primary, #ff985c);
  color: #101733;
}
@media (hover: hover) {
  button:enabled:hover {
    background: var(--soft);
  }
  .loading button:hover {
    border-color: var(--accent);
  }
  button.primary:enabled:hover {
    background: var(--action-primary-hover, #ffb484);
  }
}
</style>
