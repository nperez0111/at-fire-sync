<script setup lang="ts">
defineProps<{ origin: string }>()
</script>

<template>
  <h2 id="add-title">Pair a mobile device by QR code</h2>
  <p>Unlock Sync on your computer without typing a key on the phone.</p>
  <ol>
    <li>
      Set the custom account address in Firefox for <a href="/setup/ios">iPhone or iPad</a> or
      <a href="/setup/android">Android</a>. Choose the QR scanner in Firefox’s sign-in screen
      (<strong>Ready to Scan</strong> on iOS). If it’s missing, use manual sign-in.
    </li>
    <li>
      On your computer, open
      <a href="/pair" target="_blank" rel="noopener noreferrer">{{ origin }}/pair</a>. If prompted,
      sign in with the same Atmosphere account and unlock Sync.
    </li>
    <li>
      Scan the code in Firefox. Approve on the computer only if both numbers match, then finish
      signing in on your phone.
    </li>
  </ol>
  <a class="pill primary" href="/pair" target="_blank" rel="noopener noreferrer">
    Show QR code on this computer ↗
  </a>
  <p class="af-note">
    For another computer, follow the <a href="#configure">desktop guide</a> and use a passkey or
    recovery key. Already set the address? Sign in manually on
    <a href="/setup/ios#ios-signin">iPhone or iPad</a> or
    <a href="/setup/android#android-signin">Android</a>.
  </p>
</template>
