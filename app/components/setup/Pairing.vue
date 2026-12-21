<script setup lang="ts">
import SetupValue from './Value.vue'

defineProps<{ origin: string }>()
</script>

<template>
  <h2 id="add-title" tabindex="-1">Pair a phone or tablet by QR&nbsp;code</h2>
  <p>
    Start on a <strong>computer already connected to Sync</strong>. Keep this guide open there. You
    won’t need to type your recovery key on the phone or tablet.
  </p>
  <ol>
    <li>
      <h3>On your phone or tablet</h3>
      Set this account server in Firefox, then open the scanner:
      <SetupValue id="pair-account" :text="origin" address />
      <ul>
        <li>
          <a href="/setup/ios">iPhone or iPad</a>: choose
          <strong>Settings → Sync and Save Data → Ready to Scan</strong>.
        </li>
        <li>
          <a href="/setup/android">Android</a>: after restarting Firefox, choose
          <strong>⋮ → Sign in</strong> and open the QR scanner. If it’s missing,
          <a href="/setup/android#android-signin">sign in manually</a>.
        </li>
      </ul>
    </li>
    <li>
      <h3>On your computer</h3>
      Open the QR code in a new tab. If prompted, sign in with the same Atmosphere account and
      unlock Sync.
      <a class="pill primary" href="/pair" target="_blank" rel="noopener noreferrer">
        Show QR code on this computer ↗
      </a>
    </li>
    <li>
      <h3>Compare both screens</h3>
      Scan the code in Firefox on your mobile device.
      <p class="safety">
        <strong>Approve on the computer only if both numbers match.</strong> If they differ, cancel
        pairing.
      </p>
      Finish signing in on your phone or tablet. Check your sync on
      <a href="/setup/ios#ios-check">iPhone or iPad</a> or
      <a href="/setup/android#android-check">Android</a>.
    </li>
  </ol>
  <h3>No computer handy?</h3>
  <p class="af-note">
    Follow the <a href="/setup/ios">iOS</a> or <a href="/setup/android">Android</a> guide to set the
    account server. Already done that? Sign in with your passkey or saved recovery key on
    <a href="/setup/ios#ios-signin">iPhone or iPad</a> or
    <a href="/setup/android#android-signin">Android</a>.
  </p>
  <h3>Adding another computer?</h3>
  <p>
    Follow the <a href="#configure">desktop guide</a> with the same account and server. Use your
    passkey or saved recovery key.
  </p>
</template>

<style scoped>
h2 {
  text-wrap: balance;
  border-radius: 0.25rem;
}
ol > li + li {
  border-top: 1px solid var(--line);
  padding-top: 1rem;
}
ol > li > h3 {
  margin-top: 0;
}
h3 {
  text-wrap: balance;
  font-size: 1.15rem;
  margin-block: 1.4rem 0.45rem;
  letter-spacing: -0.025em;
}
.pill {
  display: flex;
  width: fit-content;
  margin-top: 0.8rem;
  text-align: center;
}
</style>
