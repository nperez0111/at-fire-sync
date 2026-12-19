<script setup lang="ts">
const repository = 'https://github.com/nperez0111/at-fire-sync'
</script>

<template>
  <section class="questions wrap" id="faq" aria-labelledby="faq-title" tabindex="-1">
    <div>
      <div class="eyebrow" id="faq-title">FAQ</div>
      <h2>Good to know.</h2>
    </div>
    <div>
      <details>
        <summary>Do I need a Mozilla account?</summary>
        <p>
          No. Sign in with your Bluesky or other Atmosphere account. Your personal data server (PDS)
          must support <a href="https://atproto.com/guides/spaces">AT Protocol Spaces</a>. Support
          is still rolling out.
        </p>
      </details>
      <details>
        <summary>Can I use my current Firefox profile?</summary>
        <p>
          Yes. If you use Mozilla Sync, sync now, then sign out and keep your data on this device.
          AT Fire Sync syncs the data in your profile, not records stored only at Mozilla. Use a
          separate profile if you want to keep using both services side by side.
        </p>
      </details>
      <details>
        <summary>What can the servers see?</summary>
        <p>
          Firefox encrypts record contents such as bookmarks before upload. Sync metadata, record
          sizes and timing can still be visible. The account service delivers the sign-in code that
          handles your key, so choose a service you trust.
          <a href="/privacy">Read about privacy</a>.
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
          <a :href="`${repository}/blob/main/docs/self-hosting.md`">host it yourself</a>. If you
          switch servers, you can keep your Space and recovery key.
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
          Use the same Atmosphere account and unlock with a passkey or recovery key. See the
          <a href="/setup/ios">iPhone and iPad guide</a> or the
          <a href="/setup/android">Android guide</a>.
        </p>
      </details>
    </div>
  </section>
</template>

<style scoped>
.questions {
  border-top: 1px solid var(--line);
  padding-block: clamp(60px, 8vw, 100px);
}
h2 {
  margin: 16px 0 12px;
  font-size: clamp(38px, 4vw, 59px);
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
  padding: 20px 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1em;
  font: 700 21px/1.4 var(--sans);
  letter-spacing: -0.03em;
  cursor: pointer;
}
.questions summary::-webkit-details-marker {
  display: none;
}
.questions summary:after {
  content: '+';
  content: '+' / '';
  color: var(--accent);
  font-size: 26px;
}
.questions [open] summary:after {
  content: '−';
  content: '−' / '';
}
.questions p {
  padding: 0 24px 20px 0;
}
@media (max-width: 740px) {
  .questions {
    display: block;
  }
}
</style>
