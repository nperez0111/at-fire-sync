<script setup lang="ts">
import SetupGuide from '~/components/setup/Guide.vue'
import SetupImage from '~/components/setup/Image.vue'
import SetupValue from '~/components/setup/Value.vue'
</script>

<template>
  <SetupGuide platform="configure">
    <template #default="{ origin }">
      <ol>
        <li>
          In your current Firefox profile, open a new tab. Paste this into the address bar, press
          <strong>Enter</strong> and accept the warning if asked.
          <SetupValue id="config" text="about:config" />
        </li>
        <li>
          Search for this preference:
          <SetupValue id="pref" text="identity.fxaccounts.autoconfig.uri" />
        </li>
        <li>
          Click the pencil on the right to edit the setting.
          <SetupImage file="desktop-edit.svg" :width="320" :height="112" />
          <details>
            <summary>I see a plus sign instead of a pencil</summary>
            Choose <strong>String</strong> and click <strong>+</strong> to add the setting.
            <SetupImage file="desktop-add.svg" :width="320" :height="96" />
          </details>
        </li>
        <li>
          Paste this address exactly as shown, without a slash at the end. Press
          <strong>Enter</strong> to save.
          <SetupValue id="account" :text="origin" />
        </li>
      </ol>
    </template>
    <template #signin>
      <li>
        Open <strong>Menu → Settings → Sync</strong> and choose <strong>Sign in to sync</strong>.
        <SetupImage file="desktop-signin.svg" :width="320" :height="112" />
      </li>
    </template>
    <template #check>
      Open <strong>Menu → Settings → Sync</strong> and look for your account.
    </template>
  </SetupGuide>
</template>
