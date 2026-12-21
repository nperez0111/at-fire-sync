<script setup lang="ts">
import type { ResetData } from '../../../shared/settings'
import Confirmation from '../../components/settings/Confirmation.vue'
import AccountBack from '../../components/settings/AccountBack.vue'

const { confirming, did, originalBinding, pending, erase, csrf } =
  await usePageData<ResetData>('/api/settings/delete')
</script>

<template>
  <section class="sheet deletion">
    <AccountBack href="/settings/account#reset">Back to reset &amp; deletion</AccountBack>
    <h1>
      {{ confirming ? 'Confirm AT Fire Sync account deletion' : 'Delete AT Fire Sync account' }}
    </h1>
    <p>Atmosphere account ID <code>{{ did }}</code></p>
    <p v-if="pending" role="alert">
      Space deletion is incomplete. Some records may already be gone. Your devices are disconnected
      and Sync is blocked until you finish erasing the data.
    </p>
    <p class="warning">
      <strong>This permanently removes your account from this server</strong>, including settings,
      sign-in permissions and device history. All browsers and Firefox devices will be signed out of
      AT Fire Sync.
    </p>
    <p>Your Atmosphere account, other AT collections and local copies on your devices are kept.</p>
    <form method="post" :action="confirming ? '/settings/delete' : '/settings/delete/login'">
      <input type="hidden" name="csrf" :value="csrf" />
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
      <Confirmation
        v-if="confirming"
        :did="did"
        :original-binding="originalBinding"
        :label="erase ? 'Delete account and erase Sync data' : 'Delete account only'"
      />
      <template v-else>
        <p>
          Sign in again with the same Atmosphere account to review your choice. This clears saved
          access in this browser even if you cancel at confirmation.
        </p>
        <div class="account-actions">
          <button class="pill primary">Sign in again to continue</button>
          <a class="pill" href="/settings/account#reset">Cancel</a>
        </div>
      </template>
    </form>
  </section>
</template>

<style scoped src="../../components/settings/account-actions.css"></style>
<style scoped>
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
