<script setup lang="ts">
import type { ResetData } from '../../../shared/settings'
import Confirmation from '../../components/settings/Confirmation.vue'

const { confirming, did, pending, erase, csrf } =
  await usePageData<ResetData>('/api/settings/delete')
</script>

<template>
  <section class="sheet deletion">
    <a href="/settings">← Account &amp; devices</a>
    <h1>{{ confirming ? 'Confirm account deletion' : 'Delete AT Fire Sync account' }}</h1>
    <code>{{ did }}</code>
    <p v-if="pending" role="alert">
      Space deletion is incomplete. Some records may already be gone. Your devices are disconnected
      and Sync is blocked until you finish erasing the data.
    </p>
    <p>
      This permanently removes your settings, sign-in permissions and device history from this
      server. All browsers and Firefox devices will be signed out of AT Fire Sync.
    </p>
    <p>Your Atmosphere account, other AT collections and local copies on your devices are kept.</p>
    <form method="post" :action="confirming ? '/settings/delete' : '/settings/delete/login'">
      <input type="hidden" name="csrf" :value="csrf" />
      <div class="space-choice">
        <strong v-if="confirming || pending">
          {{
            erase || pending
              ? 'Also erase Firefox Sync data from my AT Space'
              : 'Keep Firefox Sync data in my AT Space'
          }}
        </strong>
        <label v-else>
          <input type="checkbox" name="space" value="erase" autocomplete="off" />
          Also erase Firefox Sync data from my AT Space
        </label>
        <input v-if="pending && !confirming" type="hidden" name="space" value="erase" />
        <p v-if="erase !== false">
          Erasing removes all encrypted snapshots, including bookmarks, passwords, history, tabs and
          passkey backups. Back up your devices and stop other Sync servers first.
        </p>
        <p v-if="!erase && !pending">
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
        :label="erase ? 'Delete account and erase Sync data' : 'Delete account only'"
      />
      <template v-else>
        <p>
          Sign in again with the same Atmosphere account. You’ll review your choice before deleting.
        </p>
        <button class="pill primary">Sign in again to continue</button>
        <a href="/settings">Cancel</a>
      </template>
    </form>
  </section>
</template>

<style scoped>
.deletion [role='alert'] {
  color: var(--error);
  font-weight: 600;
}
.space-choice {
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 20px;
  margin-bottom: 24px;
  background: var(--soft);
}
.space-choice p:last-child {
  margin-bottom: 0;
}
.space-choice label {
  display: flex;
  align-items: baseline;
  gap: 12px;
  cursor: pointer;
}
.space-choice input[type='checkbox'] {
  flex: none;
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--accent);
}
.deletion .pill.primary {
  margin: 0 16px 12px 0;
  white-space: normal;
}
</style>
