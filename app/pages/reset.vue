<script setup lang="ts">
import type { ResetData } from '../../shared/settings'
import Confirmation from '../components/settings/Confirmation.vue'

const { confirming, did, pending, csrf } = await usePageData<ResetData>('/api/reset')
</script>

<template>
  <section class="sheet reset">
    <a href="/settings">← Account &amp; devices</a>
    <h1>
      {{ confirming ? 'Permanently delete Firefox Sync data?' : 'Forgot your recovery key?' }}
    </h1>
    <p>Atmosphere account: <code>{{ did }}</code></p>
    <p v-if="pending" role="alert">
      Reset is incomplete. Devices are disconnected and some data may already be gone. Check your
      provider’s Space permissions and retry. Sync is blocked until the reset finishes.
    </p>
    <p v-else>
      Before you reset, <a href="/settings/recovery">check your downloaded key or use a passkey</a>.
      Try your password manager or a device where you recently signed in, too.
    </p>
    <p class="warning">
      This permanently deletes all Firefox Sync snapshots in your AT Space, including synced
      bookmarks, passwords, history and tabs, plus all passkey backups. It disconnects every device
      and browser session on this server. Other AT collections are kept.
    </p>
    <p>
      Back up your devices first. Local copies stay on your devices and can sync again when you
      reconnect. Stop any other Sync servers using this Space.
    </p>
    <form method="post" :action="confirming ? '/reset' : '/reset/login'">
      <input type="hidden" name="csrf" :value="csrf" />
      <Confirmation v-if="confirming" label="Delete Sync data and disconnect all devices" />
      <template v-else>
        <p>Sign in again with this Atmosphere account. You’ll confirm deletion in the next step.</p>
        <button class="pill primary">Sign in again to reset Sync</button>
      </template>
    </form>
    <a v-if="!confirming" :href="pending ? '/settings' : '/connect'">Cancel</a>
  </section>
</template>

<style scoped>
.reset [role='alert'] {
  color: var(--error);
  font-weight: 600;
}
.reset .warning {
  padding: 1rem 1.25rem;
  border-left: 4px solid var(--error);
  border-radius: 0.5rem;
  background: var(--panel);
  color: var(--ink);
}
.reset .pill.primary {
  white-space: normal;
  margin-bottom: 12px;
}
</style>
