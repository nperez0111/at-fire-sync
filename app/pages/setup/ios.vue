<script setup lang="ts">
import SetupGuide from '~/components/setup/Guide.vue'
import SetupImage from '~/components/setup/Image.vue'
import SetupValue from '~/components/setup/Value.vue'
</script>

<template>
  <SetupGuide platform="ios">
    <template #address="{ origin }">
      <SetupValue class="first-address" id="ios-server" :text="origin" address />
    </template>
    <template #default="{ origin }">
      <ol>
        <li>
          Keep this guide open. In Firefox, open <strong>Menu → Settings</strong>. Scroll down to
          <strong>About</strong>. Tap the row with the Firefox version number
          <strong>five times</strong>. Your numbers may look different.
          <SetupImage file="ios-version.svg" :width="360" :height="164" />
        </li>
        <li>
          Scroll back up and tap <strong>Advanced Sync Settings</strong>, just below
          <strong>Sync and Save Data</strong>.
          <SetupImage file="ios-account.svg" :width="360" :height="132" />
        </li>
        <li>
          Turn on <strong>Use Custom FxA Content Server</strong>. Leave the other three switches
          off.
          <SetupImage file="ios-servers.svg" :width="360" :height="286" />
        </li>
        <li>
          Touch and hold the box under
          <strong>Custom Account Content Server URI</strong>, then tap <strong>Paste</strong>.
          <details>
            <summary>Copy the address again</summary>
            <SetupValue id="ios-account" :text="origin" address again />
          </details>
        </li>
        <li>Go back to the main Firefox Settings screen.</li>
      </ol>
    </template>
    <template #signin>
      <li>
        In Firefox Settings, tap <strong>Sync and Save Data</strong>.
        <SetupImage file="ios-signin.svg" :width="360" :height="90" />
      </li>
      <li>
        Tap <strong>Use Email Instead</strong> to sign in with your Atmosphere handle.
        <strong>Ready to Scan</strong> is only for pairing with a QR code from your computer.
        <SetupImage file="ios-email.svg" :width="360" :height="122" />
      </li>
    </template>
    <template #check>
      Open <strong>Menu → Settings</strong> in Firefox and look for your account.
    </template>
  </SetupGuide>
</template>
