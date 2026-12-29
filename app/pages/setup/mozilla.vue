<script setup lang="ts">
import SetupValue from '~/components/setup/Value.vue'

const serverPrefs = [
  'identity.fxaccounts.remote.root',
  'identity.fxaccounts.auth.uri',
  'identity.fxaccounts.remote.oauth.uri',
  'identity.fxaccounts.remote.profile.uri',
  'identity.fxaccounts.remote.pairing.uri',
  'identity.sync.tokenserver.uri',
]
</script>

<template>
  <article class="af-setup">
    <p class="af-kicker">Firefox on desktop</p>
    <h1>Switch back to Mozilla</h1>
    <p>
      If Firefox’s built-in VPN opens AT Fire Sync when you choose <strong>Get Started</strong>,
      follow these steps in the affected profile. Firefox uses the same account server for VPN and
      Sync. Switching back leaves your Space and other devices unchanged.
    </p>
    <section class="af-panel">
      <h2>1. Sign out in Firefox</h2>
      <p>
        Keep your AT Fire Sync recovery key. In Firefox, choose <strong>Sync Now</strong>, wait for
        it to finish, then open the Firefox menu, select your account and sign out.
        <strong>Leave any option to delete local data unchecked.</strong>
        Already signed out of Firefox? Go to step 2.
      </p>
      <h2>2. Restore the default servers</h2>
      <p>Open this address in a new tab and accept the warning if prompted:</p>
      <SetupValue id="config" text="about:config" />
      <p>
        Search for this preference. Click <strong>Reset</strong> (the curved arrow) or
        <strong>Delete</strong> (the trash can) if you added it yourself.
      </p>
      <SetupValue id="autoconfig" text="identity.fxaccounts.autoconfig.uri" />
      <p>
        Firefox saves other server addresses separately. Signing out usually clears them. Search for
        each name below and reset any that still point to AT Fire Sync. Skip missing or default
        entries.
      </p>
      <SetupValue v-for="pref in serverPrefs" :id="pref" :key="pref" :text="pref" />
      <h2>3. Check where Firefox sends you</h2>
      <p>
        Quit and reopen Firefox. Choose <strong>Get Started</strong> in the VPN panel or
        <strong>Settings → Sync → Sign in to sync</strong>. Check that the address is
        <strong>accounts.firefox.com</strong> before entering your Mozilla account details. If AT
        Fire Sync still opens, close the tab and recheck step 2 in this profile.
      </p>
      <p>
        Turning on Mozilla Sync can merge local data with your Mozilla account. To keep them
        separate, create a new profile in <code>about:profiles</code> and sign in there instead.
      </p>
    </section>
  </article>
</template>

<style scoped>
h2:not(:first-child) {
  margin-top: 2rem;
}
</style>
