<script setup lang="ts">
import SetupGuide from '~/components/setup/Guide.vue'
import SetupImage from '~/components/setup/Image.vue'
import SetupValue from '~/components/setup/Value.vue'
</script>

<template>
  <SetupGuide platform="ios">
    <template #default="{ origin }">
      <ol>
        <li>
          On your iPhone or iPad, tap <strong>Copy</strong>. You’ll paste this address into Firefox
          in a moment.
          <SetupValue id="ios-account" :text="origin" />
        </li>
        <li>
          In Firefox, open <strong>Menu → Settings</strong>. Scroll down to <strong>About</strong>.
          Tap the row with the Firefox version number <strong>five times</strong>. Your numbers may
          look different.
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
          Touch and hold the box under <strong>Custom Account Content Server URI</strong>, then tap
          <strong>Paste</strong>.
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
        Below “Ready to Scan,” tap <strong>Use Email Instead</strong>. You’ll use your Atmosphere
        handle, even though the button says “Email.”
        <SetupImage file="ios-email.svg" :width="360" :height="122" />
      </li>
    </template>
    <template #check>
      Open <strong>Menu → Settings</strong> in Firefox and look for your account.
    </template>
  </SetupGuide>
</template>
