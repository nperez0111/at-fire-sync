<script setup lang="ts">
import SetupGuide from '~/components/setup/Guide.vue'
import SetupImage from '~/components/setup/Image.vue'
import SetupValue from '~/components/setup/Value.vue'
</script>

<template>
  <SetupGuide platform="configure">
    <template #profile>
      <details>
        <summary>Want a separate profile?</summary>
        Use your current profile to bring bookmarks and passwords with you. To keep them separate,
        open <code>about:profiles</code> in a new tab, create a new profile and launch it. Continue
        setup in that profile.
      </details>
    </template>
    <template #default="{ origin }">
      <ol>
        <li>
          Open a new Firefox tab. Paste this into the address bar:
          <SetupValue id="config" text="about:config" />
          Press <strong>Enter</strong> and accept the warning if asked.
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
          Copy this address, paste it without a slash at the end and press
          <strong>Enter</strong> to save.
          <SetupValue id="desktop-server" :text="origin" address />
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
