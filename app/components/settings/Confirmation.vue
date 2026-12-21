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
      <button class="pill destructive">{{ label }}</button>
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
#confirm:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
}
#confirm:user-invalid {
  border-color: var(--error);
  background: color-mix(in srgb, var(--error) 6%, var(--field));
}
#confirm:valid {
  border-color: var(--accent);
  background: var(--soft);
}
.pill.destructive {
  border-color: var(--border);
  color: var(--error);
}
@media (prefers-reduced-motion: no-preference) {
  #confirm,
  .pill.destructive {
    transition:
      background-color 160ms ease-out,
      border-color 160ms ease-out,
      box-shadow 160ms ease-out;
  }
  .pill.destructive:active {
    scale: none;
  }
}
</style>
