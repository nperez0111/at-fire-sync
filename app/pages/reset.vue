<script setup lang="ts">
import type { ResetData } from '../../shared/settings'
import Confirmation from '../components/settings/Confirmation.vue'
import AccountBack from '../components/settings/AccountBack.vue'

const { confirming, did, originalBinding, pending, csrf } =
  await usePageData<ResetData>('/api/reset')
</script>

<template>
  <section class="sheet reset">
    <AccountBack href="/settings/account#reset">Back to reset &amp; deletion</AccountBack>
    <h1>
      {{ confirming ? 'Permanently delete Firefox Sync data?' : 'Reset Firefox Sync' }}
    </h1>
    <p>Atmosphere account ID <code>{{ did }}</code></p>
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
    <p class="warning">
      <strong>Resetting Sync permanently deletes all Firefox Sync snapshots in your AT Space</strong
      >, including synced bookmarks, passwords, history and tabs, plus all passkey backups. It
      disconnects every device and browser session on this server. Other AT collections are kept.
    </p>
    <p>
      Back up your devices first. Local copies stay on your devices and can sync again when you
      reconnect. Stop any other Sync servers using this Space.
    </p>
    <form method="post" :action="confirming ? '/reset' : '/reset/login'">
      <input type="hidden" name="csrf" :value="csrf" />
      <Confirmation
        v-if="confirming"
        :did="did"
        :original-binding="originalBinding"
        label="Delete Sync data and disconnect all devices"
      />
      <template v-else>
        <p>
          Sign in again with the same Atmosphere account to review the reset. This clears saved
          access in this browser even if you cancel at confirmation.
        </p>
        <div class="account-actions">
          <button class="pill" :class="{ primary: pending }">Sign in again to reset Sync</button>
          <a class="pill" :href="pending ? '/settings' : '/settings/account#reset'">Cancel</a>
        </div>
      </template>
    </form>
  </section>
</template>

<style scoped src="../components/settings/account-actions.css"></style>
<style scoped>
.reset form button.pill {
  border: 1px solid currentColor;
  background: transparent;
  color: var(--error);
}
.reset form button.pill:hover {
  background: color-mix(in srgb, var(--error) 10%, var(--paper));
}
.reset h2 {
  font-size: 1.35rem;
  line-height: 1.2;
}
.recover {
  margin-block: 20px 28px;
  padding: clamp(16px, 3vw, 24px);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 18px;
}
.recover .pill {
  min-height: 48px;
  padding: 10px 16px;
  font-size: 16px;
  white-space: normal;
  text-align: center;
}
</style>
