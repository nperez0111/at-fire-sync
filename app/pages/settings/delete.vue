<script setup lang="ts">
import type { ResetData } from '../../../shared/settings'
import ResetForm from '../../components/settings/ResetForm.vue'
import AccountSheet from '../../components/settings/AccountSheet.vue'

const data = await usePageData<ResetData>('/api/settings/delete')
const { confirming, did, pending, erase } = data
</script>

<template>
  <AccountSheet
    class="deletion"
    back-href="/settings/account#reset"
    back-label="Back to reset &amp; deletion"
    :heading="confirming ? 'Confirm AT Fire Sync account deletion' : 'Delete AT Fire Sync account'"
    :did="did"
  >
    <p v-if="pending" role="alert">
      Space deletion is incomplete. Some records may already be gone. Your devices are disconnected
      and Sync is blocked until you finish erasing the data.
    </p>
    <p class="warning">
      <strong>This permanently removes your account from this server</strong>, including settings,
      sign-in permissions and device history. All browsers and Firefox devices will be signed out of
      AT Fire Sync.
    </p>
    <p>
      <strong>What stays:</strong> Your Atmosphere account, other AT collections and local copies on
      your devices are kept.
    </p>
    <a v-if="!pending && !confirming" class="recovery" href="/settings/recovery">
      Check your recovery options before deleting
    </a>
    <ResetForm action="/settings/delete" :data="data">
      <div class="space-choice" :class="{ erasing: erase || pending }">
        <strong v-if="confirming || pending">
          {{
            erase || pending
              ? 'Also erase Firefox Sync data from my AT Space'
              : 'Keep Firefox Sync data in my AT Space'
          }}
        </strong>
        <label v-else>
          <input
            type="checkbox"
            name="space"
            value="erase"
            autocomplete="off"
            aria-describedby="erase-note keep-note"
          />
          Also erase Firefox Sync data from my AT Space
        </label>
        <input v-if="pending && !confirming" type="hidden" name="space" value="erase" />
        <p v-if="erase !== false" id="erase-note">
          Erasing removes all encrypted snapshots, including bookmarks, passwords, history, tabs and
          passkey backups. Back up your devices and stop other Sync servers first.
        </p>
        <p v-if="!erase && !pending" id="keep-note">
          {{
            confirming
              ? 'Your snapshots and passkey backups will stay with your AT provider.'
              : 'Leave unchecked to keep your snapshots and passkey backups.'
          }}
          Save your recovery key so you can reconnect later.
        </p>
      </div>
    </ResetForm>
  </AccountSheet>
</template>

<style scoped>
.recovery {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-weight: 600;
  text-underline-offset: 3px;
}
.space-choice p {
  margin-block: 0.65rem;
  font-size: 0.94rem;
}
.space-choice:has(:checked) #erase-note,
.space-choice:not(:has(:checked)) #keep-note,
.deletion strong {
  color: var(--ink);
}
.space-choice.erasing,
.space-choice:has(:checked) {
  border-color: var(--error);
  background: color-mix(in srgb, var(--error) 7%, var(--paper));
}
.space-choice {
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: clamp(16px, 3vw, 24px);
  margin-bottom: 24px;
  background: var(--panel);
}
.space-choice p:last-child {
  margin-bottom: 0;
}
.space-choice:has(:focus-visible) {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
}
@media (prefers-reduced-motion: no-preference) {
  .space-choice {
    transition:
      background-color 160ms ease-out,
      border-color 160ms ease-out,
      box-shadow 160ms ease-out;
  }
  .space-choice p {
    transition: color 160ms ease-out;
  }
}
.space-choice label {
  min-height: 44px;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  cursor: pointer;
}
.space-choice input[type='checkbox'] {
  flex: none;
  width: 21px;
  height: 21px;
  margin: 2px 0 0;
  accent-color: var(--error);
}
</style>
