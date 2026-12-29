<script setup lang="ts">
const repository = 'https://github.com/nperez0111/at-fire-sync'
</script>

<template>
  <section id="faq" class="questions wrap" aria-labelledby="faq-title" tabindex="-1">
    <div>
      <div class="eyebrow">FAQ</div>
      <h2 id="faq-title">Common questions</h2>
    </div>
    <div>
      <details>
        <summary>Which accounts support personal Spaces?</summary>
        <p>
          The Atmosphere is a network of apps that use AT Protocol, including Bluesky. If you have a
          Bluesky handle, you already have an Atmosphere account. You don’t need a Mozilla account.
        </p>
        <p>
          Your account provider also needs to support
          <a href="https://atproto.com/guides/spaces">personal Spaces</a>. A Space keeps your
          encrypted Firefox data separate from public posts. Support is still rolling out, so check
          with your provider if you’re unsure.
        </p>
      </details>
      <details>
        <summary>How do I add another device?</summary>
        <p>
          Already connected on a computer?
          <a href="/setup#add">Pair a phone or tablet by QR code</a>. For another computer, follow
          the <a href="/setup">desktop guide</a>. Use the same server and handle. If asked to save a
          new key, stop and check both before continuing.
        </p>
      </details>
      <details>
        <summary>Can I use my current Firefox profile?</summary>
        <p>
          Yes. If you use Mozilla Sync, sync now, then sign out and keep your data on this device.
          AT Fire Sync syncs the data in your profile, not records stored only at Mozilla. Use a
          separate profile if you want to keep using both services side by side. On desktop, you can
          <a href="/setup/mozilla">switch back to Mozilla</a> at any time.
        </p>
      </details>
      <details>
        <summary>What can the servers see?</summary>
        <p>
          Firefox encrypts record contents such as bookmarks before upload. Sync metadata, record
          sizes and timing can still be visible. The account service delivers the browser code that
          handles your key, so choose a service you trust.
          <a href="/privacy">Read about privacy</a>.
        </p>
      </details>
      <details>
        <summary>Can I browse my synced data on the web?</summary>
        <p>
          Yes. Choose “Log in” to open your dashboard, or “Dashboard” if you’re already logged in.
          Logging in here doesn’t connect Firefox. From Overview, open Bookmarks, History, Passwords
          or Zen Spaces. For other collections, choose Inspect records under
          <a href="/settings/account#data">Account → Data</a>
          to see JSON.
        </p>
        <p>
          Use a private device: your browser <a href="/privacy#unlocking">saves your key locally</a>
          so you can return while signed in. Choose “Lock Sync data” in the account menu to remove
          the saved key.
        </p>
      </details>
      <details>
        <summary>Where does my data go?</summary>
        <p>
          Your personal data server hosts your Firefox Space. Approve access when you sign in and
          we’ll find or create that Space for you.
        </p>
      </details>
      <details>
        <summary>Can I run my own Sync server?</summary>
        <p>
          Yes. AT Fire Sync is open source under the Mozilla Public License 2.0. You can
          <a :href="repository">inspect the code on GitHub</a>, contribute a fix or
          <a :href="`${repository}/blob/main/docs/self-hosting.md`">host it yourself</a>. Before
          <a :href="`${repository}/blob/main/docs/portability.md`">switching servers</a>, verify
          your original recovery key and stop syncing to the old server. You’ll need that key:
          passkeys from the old host won’t unlock Sync on the new one.
        </p>
      </details>
      <details>
        <summary>What happens if I lose my key?</summary>
        <p>
          If you have a passkey, open <a href="/settings/recovery">Passkeys &amp; recovery</a>
          to see your recovery key. If you’ve lost both, keep your connected profile intact and back
          up local data before making changes.
        </p>
      </details>
      <details>
        <summary>Does this work on mobile?</summary>
        <p>
          Yes. Your phone can be your first device. Follow the
          <a href="/setup/ios">iPhone and iPad guide</a> or the
          <a href="/setup/android">Android guide</a> and save the recovery key your browser
          generates. Already syncing on a computer? You can also
          <a href="/setup#add">pair an additional mobile device by QR code</a>.
        </p>
      </details>
    </div>
  </section>
</template>

<style scoped>
.questions {
  border-top: 1px solid var(--line);
  padding-block: clamp(60px, 8vw, 100px);
  /* Keep the section padding and eyebrow above the heading when fonts settle. */
  scroll-margin-top: 4rem;
}
h2 {
  margin: 16px 0 12px;
  width: fit-content;
  font-size: clamp(38px, 4vw, 59px);
}
#faq:focus {
  outline: none;
}
#faq:focus h2 {
  outline: 2px solid var(--focus);
  outline-offset: 5px;
  border-radius: 0.25rem;
}
p {
  color: var(--muted);
}
.questions {
  display: grid;
  grid-template-columns: 38% auto;
  gap: 4%;
}
.questions details {
  border-bottom: 1px solid var(--line);
}
.questions summary {
  position: relative;
  padding: 20px 2em 20px 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1em;
  font: 700 clamp(1.05rem, 3vw, 1.24rem)/1.4 var(--sans);
  letter-spacing: -0.03em;
  cursor: pointer;
}
.questions details[open] summary,
.questions summary:hover {
  color: var(--accent);
}
.questions summary::-webkit-details-marker {
  display: none;
}
.questions summary::before,
.questions summary::after {
  content: '';
  position: absolute;
  right: 0.1em;
  width: 0.8em;
  border-top: 2px solid var(--accent);
}
.questions details:not([open]) summary::after {
  transform: rotate(90deg);
}
@media (prefers-reduced-motion: no-preference) {
  .questions summary::after {
    transition: transform 150ms var(--motion-ease);
  }
}
.questions p {
  padding: 0 24px 20px 0;
}
@media (max-width: 740px) {
  .questions {
    display: block;
    padding-block: 2rem;
  }
  .questions p {
    padding-right: 0;
  }
}
</style>
