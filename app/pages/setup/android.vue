<script setup lang="ts">
import SetupGuide from '~/components/setup/Guide.vue'
import SetupImage from '~/components/setup/Image.vue'
import SetupValue from '~/components/setup/Value.vue'
</script>

<template>
  <SetupGuide platform="android">
    <template #address="{ origin }">
      <SetupValue class="first-address" id="android-server" :text="origin" address />
    </template>
    <template #default="{ origin }">
      <ol>
        <li>
          Keep this guide open. In Firefox, tap the <strong>three dots (⋮)</strong>, then
          <strong>Settings</strong>. Scroll down to the bottom and tap
          <strong>About Firefox</strong>.
          <SetupImage file="android-about.webp" :width="532" :height="235" />
        </li>
        <li>
          Tap the big Firefox logo <strong>five times</strong>. Look for a short message that says
          “Debug menu enabled.” This reveals a hidden setting.
          <SetupImage file="android-logo.webp" :width="532" :height="278" />
        </li>
        <li>
          Go back one screen to <strong>Settings</strong>. Scroll to the top and tap
          <strong>Sync Debug</strong> just below Sign in.
          <SetupImage file="android-debug.webp" :width="532" :height="344" />
        </li>
        <li>
          Leave the other two addresses empty. Tap <strong>Custom Mozilla account server</strong>.
          Clear the box, paste the address without a trailing slash and tap <strong>OK</strong>.
          <details>
            <summary>Copy the address again</summary>
            <SetupValue id="android-account" :text="origin" address again />
          </details>
          <SetupImage file="android-account.webp" :width="532" :height="321" />
          Check that the address now appears under
          <strong>Custom Mozilla account server</strong>.
        </li>
        <li>
          <p class="safety">
            <strong>Firefox will close in the next step.</strong> If you’re reading this guide in
            Firefox, bookmark it first. When you reopen Firefox, choose
            <strong>⋮ → Sign in</strong>.
          </p>
          Tap <strong>Stop Firefox</strong> below Custom Push server. Reopen Firefox to apply the
          new setting.
          <SetupImage file="android-stop.webp" :width="532" :height="302" />
        </li>
      </ol>
    </template>
    <template #signin>
      <li>
        In Firefox, tap the <strong>three dots (⋮)</strong>, then <strong>Sign in</strong>.
        <SetupImage file="android-menu.webp" :width="532" :height="271" />
      </li>
    </template>
    <template #check>
      Tap the <strong>three dots (⋮)</strong>, then your account name. Check the time under
      <strong>Sync now</strong>.
    </template>
  </SetupGuide>
</template>
