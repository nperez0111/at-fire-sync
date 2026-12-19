<script setup lang="ts">
import SetupGuide from '~/components/setup/Guide.vue'
import SetupImage from '~/components/setup/Image.vue'
import SetupValue from '~/components/setup/Value.vue'
</script>

<template>
  <SetupGuide platform="android">
    <template #default="{ origin }">
      <ol>
        <li>
          On your Android phone or tablet, tap <strong>Copy</strong> below. You’ll paste this
          address into Firefox’s settings in a moment.
          <SetupValue id="android-account" :text="origin" />
        </li>
        <li>
          In Firefox, tap the <strong>three dots (⋮)</strong>, then <strong>Settings</strong>.
          Scroll down to the bottom and tap <strong>About Firefox</strong>.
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
          Tap <strong>Custom Mozilla account server</strong>. Even though it says “Mozilla,” this is
          where you tell Firefox to use AT Fire Sync. Leave the other two addresses empty.
          <SetupImage file="android-account.webp" :width="532" :height="321" />
        </li>
        <li>
          Clear any text in the box. Touch and hold inside the box, tap <strong>Paste</strong>, then
          tap <strong>OK</strong>. Check that the address now appears under
          <strong>Custom Mozilla account server</strong>.
        </li>
        <li>
          Tap <strong>Stop Firefox</strong>, which now appears below Custom Push server. Firefox
          will close. That’s expected. Tap the Firefox icon on your phone or tablet to open it
          again. The new setting now takes effect.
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
