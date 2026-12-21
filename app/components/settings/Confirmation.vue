<script setup lang="ts">
import { onMounted } from 'vue'
import { forgetBrowser } from '../../../src/client/browser-access'
import AccountActions from './AccountActions.vue'

const props = defineProps<{ label: string; did: string; originalBinding?: string }>()

onMounted(() => {
  // Reauthentication already revoked the original session, even if the user cancels.
  const { did, originalBinding } = props
  if (did && originalBinding) void forgetBrowser(did, originalBinding).catch(() => {})
})
</script>

<template>
  <div class="confirmation">
    <label for="confirm">Type <strong>DELETE</strong> in uppercase to confirm.</label>
    <p id="confirm-warning">This action cannot be undone.</p>
    <input
      id="confirm"
      name="confirm"
      required
      pattern="DELETE"
      title="Enter DELETE in uppercase"
      aria-describedby="confirm-warning"
      autocapitalize="characters"
      autocorrect="off"
      autocomplete="off"
      spellcheck="false"
    />
    <AccountActions>
      <button class="pill primary destructive">{{ label }}</button>
      <button class="pill" name="cancel" value="yes" formnovalidate>Cancel</button>
    </AccountActions>
  </div>
</template>

<style scoped>
.confirmation {
  padding-top: 1rem;
  border-top: 1px solid var(--line);
}
.confirmation label strong {
  font-family: ui-monospace, monospace;
  letter-spacing: 0.08em;
}
#confirm-warning {
  color: var(--error);
  margin: 0.25rem 0 0.75rem;
}
#confirm {
  font-family: ui-monospace, monospace;
  letter-spacing: 0.08em;
}
.pill.primary.destructive {
  background: #ad2438;
  color: white;
}
.pill.primary.destructive:hover {
  background: #90192c;
}
</style>
