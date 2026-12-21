<script setup lang="ts">
import type { ResetData } from '../../../shared/settings'
import AccountActions from './AccountActions.vue'
import Confirmation from './Confirmation.vue'

const { data, action } = defineProps<{ data: ResetData; action: '/reset' | '/settings/delete' }>()
const reset = action === '/reset'
</script>

<template>
  <form method="post" :action="data.confirming ? action : `${action}/login`">
    <input type="hidden" name="csrf" :value="data.csrf" />
    <slot />
    <Confirmation
      v-if="data.confirming"
      :did="data.did"
      :original-binding="data.originalBinding"
      :label="
        reset
          ? 'Delete Sync data and disconnect all devices'
          : data.erase
            ? 'Delete account and erase Sync data'
            : 'Delete account only'
      "
    />
    <template v-else>
      <p>
        Sign in again with the same Atmosphere account to review
        {{ reset ? 'the reset' : 'your choice' }}.
        <strong
          >This clears saved access in this browser even if you cancel at confirmation.</strong
        >
      </p>
      <AccountActions>
        <button class="pill">
          {{ reset ? 'Sign in again to reset Sync' : 'Sign in again to continue' }}
        </button>
        <a class="pill" :href="reset && data.pending ? '/settings' : '/settings/account#reset'">
          Cancel
        </a>
      </AccountActions>
    </template>
  </form>
</template>

<style scoped>
.sheet > form {
  margin-top: 24px;
}
form > p {
  font-size: 15px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
form > p strong {
  display: block;
  margin-top: 4px;
  color: var(--ink);
}
form button.pill {
  border-color: var(--border);
}
@media (prefers-reduced-motion: no-preference) {
  form button.pill {
    transition: background-color 160ms ease-out;
  }
}
</style>
