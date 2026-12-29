<script setup lang="ts">
import SetupValue from './Value.vue'
import type { Platform } from './devices'

defineProps<{ platform: Platform; signIn: string }>()
</script>

<template>
  <aside aria-labelledby="setup-help">
    <h2 id="setup-help" class="af-help">Need a hand?</h2>
    <details v-if="platform !== 'configure'">
      <summary>
        I don’t see “{{ platform === 'ios' ? 'Advanced Sync Settings' : 'Sync Debug' }}”
      </summary>
      <p>
        Make sure you’re signed out of Firefox.
        {{
          platform === 'ios'
            ? 'In Firefox Settings, scroll down to About. Tap the Firefox version number five times. Scroll back up and look below “Sync and Save Data.”'
            : 'Open About Firefox and tap the Firefox logo five times. Go back to Settings and look below “Sign in.” If you restarted Firefox, repeat the five taps.'
        }}
        <a :href="'#' + platform">Show me where to tap</a>.
      </p>
    </details>
    <details>
      <summary>Firefox is asking me to sign in to Mozilla</summary>
      <p>
        Go back without entering your email. Check the
        <a :href="'#' + platform">account address</a>.
      </p>
      <p v-if="platform === 'ios'">
        In Advanced Sync Settings, turn on only “Use Custom FxA Content Server.”
      </p>
      <p v-if="platform === 'android'">
        In Sync Debug, the address goes only under Custom Mozilla account server, with no slash at
        the end. Leave Custom Sync server and Custom Push server empty. Keep “Use New React Mozilla
        Account page” unchecked. Tap Stop Firefox.
      </p>
      <p>Close Firefox, open it again and <a :href="'#' + signIn">sign in from Firefox</a>.</p>
    </details>
    <details>
      <summary>Nothing happens when I try to sign in</summary>
      <p>
        Opening the website in a tab won’t connect Firefox. Close Firefox, open it again, then
        <a :href="'#' + signIn">start from Firefox’s sign-in button</a>.
      </p>
    </details>
    <details>
      <summary>I don’t see my bookmarks on my other device</summary>
      <p>
        Check that both devices show the same account. On each device, open Firefox’s Sync settings,
        turn on <strong>Bookmarks</strong> and choose <strong>Sync Now</strong>. If Firefox asks you
        to sign in again, use the same account and recovery key as before.
      </p>
    </details>
    <details v-if="platform === 'ios' || platform === 'configure'">
      <summary>How do I switch back to Mozilla?</summary>
      <p v-if="platform === 'configure'">
        Follow the <a href="/setup/mozilla">desktop guide</a> to restore Firefox’s default account
        server and keep your local data.
      </p>
      <p v-else>
        Sign out in Firefox Settings. Open Advanced Sync Settings again, delete the address you
        pasted and turn off “Use Custom FxA Content Server.” Leave all four switches off. Close
        Firefox and open it again. Your saved data stays in your Space.
      </p>
    </details>
    <details>
      <summary>I can’t find my recovery key</summary>
      <p>
        Check your password manager and any backup you saved. If you set up a passkey, use it to
        view your key in <a href="/settings/recovery">Passkeys &amp; recovery</a>.
      </p>
      <p>
        Keep any device that still works signed in and back up its data. A new key can’t unlock your
        old data. If you need to start over, <a href="/signin?returnTo=/connect">sign in</a> and
        choose “Forgot your recovery key?”. Reset permanently deletes synced data and disconnects
        all devices on this server.
      </p>
    </details>
    <details v-if="platform === 'configure'" id="profile-limit">
      <summary>Switching from Mozilla Sync?</summary>
      <p>
        Firefox remembers your old account even after you sign out. To avoid mixing two people’s
        bookmarks, passwords and history, it may say
        <strong>“Account limit reached for this profile.”</strong> If you don’t see that message,
        skip these steps.
      </p>
      <p>
        If both accounts are yours and you want to bring your data with you, here’s how to keep
        using your current Firefox profile:
      </p>
      <ol>
        <li>Click <strong>Cancel</strong> in Firefox’s message.</li>
        <li>
          Open <code>about:config</code> in a new tab and search for:
          <SetupValue id="merge-pref" text="browser.profiles.sync.allow-danger-merge" />
        </li>
        <li>If it says <code>false</code>, double-click it to change it to <code>true</code>.</li>
        <li>
          Try signing in to AT Fire Sync again. Firefox should now offer to merge your data. Check
          the account and confirm the merge.
        </li>
        <li>
          If you changed the setting, double-click it again to switch it back to
          <code>false</code>. This won’t undo the merge.
        </li>
      </ol>
      <p>
        Want to keep the accounts separate, or can’t find the setting? Choose
        <strong>Create a new profile</strong> in Firefox and
        <a href="#configure">start setup there</a>.
      </p>
    </details>
  </aside>
</template>

<style scoped>
.af-help {
  margin: 2.5rem 0 1rem;
  font-size: 1.45rem;
}
details {
  border-top: 1px solid var(--line);
  scroll-margin-top: 0.75rem;
}
details:last-child {
  border-bottom: 1px solid var(--line);
}
summary {
  display: block;
  position: relative;
  min-height: 44px;
  padding: 0.95em 1.8em 0.95em 0;
  cursor: pointer;
  font: 700 clamp(1rem, 2.4vw, 1.16rem)/1.4 var(--sans);
  letter-spacing: -0.025em;
  text-wrap: pretty;
}
summary::-webkit-details-marker {
  display: none;
}
summary::before,
summary::after {
  content: '';
  position: absolute;
  inset-inline-end: 0.2em;
  top: calc(1.65em - 1px);
  width: 0.85em;
  border-top: 2px solid var(--accent);
}
details:not([open]) summary::after {
  transform: rotate(90deg);
}
details[open] summary,
summary:focus-visible {
  color: var(--accent);
}
summary:focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
  border-radius: 0.4rem;
}
@media (hover: hover) {
  summary:hover {
    color: var(--accent);
  }
}
details > p {
  color: var(--muted);
  max-width: 68ch;
}
details > summary + p {
  margin-top: 0;
}
details strong {
  color: var(--ink);
}
@media (prefers-reduced-motion: no-preference) {
  summary {
    transition: color 160ms ease-out;
  }
  summary::after {
    transition: transform 160ms ease-out;
  }
  @supports (interpolate-size: allow-keywords) and (transition-behavior: allow-discrete) {
    details::details-content {
      interpolate-size: allow-keywords;
      block-size: 0;
      overflow: clip;
      overflow-clip-margin: 8px;
      opacity: 0;
      transition:
        block-size 180ms ease-out,
        opacity 160ms ease-out,
        content-visibility 180ms allow-discrete;
    }
    details[open]::details-content {
      block-size: auto;
      opacity: 1;
    }
  }
}
</style>
