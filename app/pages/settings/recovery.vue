<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import KeyEntry from '../../components/KeyEntry.vue'
import PasskeyPanel from '../../components/PasskeyPanel.vue'
import { validateKey } from '../../../src/client/verify.ts'

const { checksum, binding } = await usePageData<{ checksum: string; binding: string }>(
  '/api/settings/recovery',
)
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
  if (checking.value || !backup.value) return
  const value = backup.value.take()
  input()
  const current = revision
  checking.value = true
  try {
    await validateKey(value, checksum)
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
    <a href="/settings">← Account overview</a>
    <h1>Passkeys &amp; recovery</h1>
    <p>
      Add a passkey to unlock Sync without typing your recovery key each time. Your browser saves an
      encrypted copy of the key in your Space. Keep the original as a backup.
    </p>
    <div id="verification" :data-account-binding="binding">
      <PasskeyPanel :checksum="checksum" @clear-backup="clear">
        <p>Check that your saved key matches this account without sending it anywhere.</p>
        <KeyEntry
          ref="backup"
          label="Saved recovery key"
          :disabled="checking"
          @input="input"
          @submit="verify"
        />
        <button type="button" id="verify" :disabled="checking" @click="verify">
          Check key locally
        </button>
        <p role="status" id="verdict">{{ verdict }}</p>
      </PasskeyPanel>
    </div>
  </section>
</template>
<style scoped>
.sheet.security {
  max-width: 42rem;
  margin-block: 2rem 4rem;
  overflow-wrap: anywhere;
}
.security :deep(:is(section, dialog)) {
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 1rem;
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
.security :deep(button:not([hidden])) {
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
