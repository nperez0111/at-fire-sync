<script setup lang="ts">
import type { ResetData } from '../../shared/settings'
import ResetForm from '../components/settings/ResetForm.vue'
import AccountSheet from '../components/settings/AccountSheet.vue'

const data = await usePageData<ResetData>('/api/reset')
const { confirming, did, pending } = data
</script>

<template>
  <AccountSheet
    class="reset"
    back-href="/settings/account#reset"
    back-label="Back to reset &amp; deletion"
    :heading="confirming ? 'Permanently delete Firefox Sync data?' : 'Reset Firefox Sync'"
    :did="did"
  >
    <p v-if="pending" role="alert">
      Reset is incomplete. Devices are disconnected and some data may already be gone. Check your
      provider’s Space permissions and retry. Sync is blocked until the reset finishes.
    </p>
    <section v-else class="recover">
      <h2>Try to recover your key first</h2>
      <p>
        <strong>Keep your working devices signed in.</strong> Look in your password manager or
        Downloads folder. If you recently connected Firefox or unlocked Pair, try that browser.
        Temporary access lasts 15 minutes. Your recovery key does not expire.
      </p>
      <p>To use a passkey, visit the server where you set it up.</p>
      <a class="pill primary" href="/settings/recovery">Review recovery options</a>
    </section>
    <h2 v-if="!pending && !confirming">Reset Sync as a last resort</h2>
    <div class="warning">
      <strong
        >Resetting Sync permanently deletes all Firefox Sync snapshots in your AT Space.</strong
      >
      <ul>
        <li>This includes synced bookmarks, passwords, history, tabs and all passkey backups.</li>
        <li>Every device and browser session on this server is disconnected.</li>
        <li>Other AT collections are kept.</li>
      </ul>
    </div>
    <p>
      <strong>Back up your devices first.</strong> Local copies stay on your devices and can sync
      again when you reconnect. Stop any other Sync servers using this Space.
    </p>
    <ResetForm action="/reset" :data="data" />
  </AccountSheet>
</template>

<style scoped>
.reset h2 {
  font-size: 1.35rem;
  line-height: 1.2;
}
.recover {
  margin-block: 20px 28px;
  padding: clamp(16px, 3vw, 24px);
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 18px;
}
.warning {
  margin-block: 1rem;
}
.warning ul {
  margin: 0.6rem 0 0;
  padding-left: 1.25rem;
}
.warning li + li {
  margin-top: 0.4rem;
}
.reset strong {
  color: var(--ink);
}
.recover p {
  margin-block: 0.75rem;
}
.recover .pill {
  min-height: 48px;
  padding: 10px 16px;
  font-size: 16px;
  white-space: normal;
  text-align: center;
}
</style>
