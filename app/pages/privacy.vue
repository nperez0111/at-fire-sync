<script setup lang="ts">
const topics = ref<HTMLDetailsElement>()

function showTopics() {
  if (topics.value) topics.value.open = true
}
</script>

<template>
  <article class="privacy wrap">
    <h1 id="privacy" tabindex="-1">Privacy</h1>
    <p>
      Firefox encrypts sensitive records before sync. No third-party analytics or remote fonts are
      used.
    </p>
    <details ref="topics" class="privacy-topics">
      <summary id="topics">
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12"
            stroke="currentColor"
            stroke-width="2"
          />
        </svg>
        <span>Browse 12 privacy topics</span>
      </summary>
      <nav aria-label="Privacy topics">
        <a href="#suggestions">Handle suggestions</a>
        <a href="#identity">Identity</a>
        <a href="#profile">Signed-in profile</a>
        <a href="#storage">Storage</a>
        <a href="#diagnostics">Diagnostics</a>
        <a href="#key">Your key</a>
        <a href="#unlocking">Unlocking data</a>
        <a href="#saved">What your browser saves</a>
        <a href="#returning">When you return</a>
        <a href="#locking">Locking data</a>
        <a href="#disconnecting">Disconnecting</a>
        <a href="#deletion">Deleting your account</a>
      </nav>
    </details>
    <h2 id="suggestions" tabindex="-1">Handle suggestions</h2>
    <p>
      As you type in the handle field, your browser sends search text to Bluesky’s public search
      service (public.api.bsky.app) and requests profile pictures from cdn.bsky.app. You can enter a
      full handle even if suggestions are unavailable.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="identity" tabindex="-1">Identity</h2>
    <p>
      AT Fire Sync uses AT Protocol OAuth to sign you in and request access to your Firefox Space.
      It stores authorization state, provider tokens, your identity, Firefox sessions, device
      details, a signing secret and a key fingerprint. A secure cookie keeps you signed in across
      browser restarts.
    </p>
    <p>
      After you reset Sync, the server remembers that your account identifier (DID) completed setup
      so you can reconnect if sign-ups close. Deleting your account removes this record.
    </p>
    <p class="notice">
      <strong>On a shared device,</strong> go to <a href="/settings">Dashboard</a>, open “Menu” on
      mobile, then select your handle or “Profile” and choose “Sign out”.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="profile" tabindex="-1">Signed-in profile</h2>
    <p>
      For every signed-in workspace account, the server sends your account identifier (DID) to
      public.api.bsky.app to look up your public Bluesky profile. If available, it fetches a JPEG
      avatar thumbnail for that same DID from cdn.bsky.app. These requests don’t forward your
      browser’s cookies or referrer. Your handle comes from your verified AT identity.
    </p>
    <p>
      The server caches the thumbnail in encrypted storage for 15 minutes. If no image is available,
      it waits one minute before trying again. Deleting your account clears this cache. The avatar
      URL your browser loads contains no session identifiers or secrets.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="storage" tabindex="-1">Storage</h2>
    <p>
      Sync temporarily stores batches locally and writes snapshots to your personal AT Space. Some
      metadata is unencrypted, including collection names and modification times. Your PDS controls
      access to the Space. Once you approve Space access, the website can read collection names,
      counts and sizes without your recovery key, even before you connect Firefox to this server.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="diagnostics" tabindex="-1">Diagnostics</h2>
    <p>
      The server stores the time of each device’s last Sync record transfer, collection counts,
      payload sizes, timestamps and a short error category. Service logs record request categories,
      status codes, latency and transfer sizes without record contents or account IDs.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="key" tabindex="-1">Your key</h2>
    <p>
      The sign-in page generates your recovery key locally and passes it encrypted to Firefox. Trust
      the server as you would any provider of software handling secrets. Save the key privately and
      never share it. Until setup finishes, the same signed-in browser can reuse an encrypted draft
      for up to a year. Connecting Firefox or manually unlocking pairing makes an encrypted local
      copy available for pairing and recovery for up to 15 minutes. Signing out or signing in again
      ends this temporary access.
    </p>
    <p>
      For each passkey, your browser encrypts a copy of the recovery key. Your personal Space stores
      that copy with the passkey name, credential ID and encryption parameters. Your passkey secret
      stays on your device or with your passkey provider. Removing the backup doesn’t delete the
      passkey.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="unlocking" tabindex="-1">Unlocking data on the web</h2>
    <p class="notice">
      <strong>Use a private device.</strong> Anyone using your signed-in browser or a script running
      on this site’s origin could use the saved key to read your data.
    </p>
    <h3>What you can see</h3>
    <p>
      With a saved key, Overview can show “Devices in your Space” without asking first. Otherwise,
      choose “Load devices” to unlock the list. Your browser decrypts Firefox’s
      <code>clients</code> records, or <code>tabs</code> records if the
      <code>clients</code> collection is absent. This read-only list shows record update times.
      “Synced devices” uses this server’s device registrations and Sync activity.
    </p>
    <p>
      Bookmarks, Zen Spaces, History, Passwords and the collection inspector decrypt records in your
      browser. Even read-only JSON can reveal private data such as passwords. Your browser encrypts
      edits before sending them to the server.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h3 id="saved" tabindex="-1">What your browser saves</h3>
    <p>
      Connecting Firefox or opening Sync data with a passkey or recovery key saves an encrypted copy
      of your recovery key in this browser. If storage is unavailable, you’ll need to verify again
      after reloading. The browser protects the saved copy with a non-extractable device key. It can
      also cache Bookmarks and Zen Spaces in IndexedDB. The cache encrypts each record separately
      and also stores Firefox’s encrypted key bundle (crypto/keys). It never saves decrypted records
      or unwrapped Firefox keys. Saving the key doesn’t extend the pairing and recovery window.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h3 id="returning" tabindex="-1">When you return</h3>
    <p>Opening Overview does not preload Bookmarks or Zen Spaces.</p>
    <p>
      After the server checks your website session online, Bookmarks and Zen Spaces can show a
      read-only preview from the cache while the site verifies your Space in the background. You may
      briefly see outdated or deleted records, even after remote access to the Space has been
      revoked. The preview lasts up to 12 seconds and can show much older data. The site hides the
      preview if verification fails and allows edits only after verification succeeds. Temporary
      unlocks and the collection inspector always use live data.
    </p>
    <p>
      You can return after restarting this browser while signed in. Signing in again to the same
      account can preserve access while the previous session is valid. If you paused access in an
      earlier version, you’ll need a passkey or recovery key to continue.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="locking" tabindex="-1">Locking Sync data</h2>
    <p>
      Choosing “Lock Sync data” in the account menu removes this account’s saved key and library
      cache from the browser. The site stops reusing them if you sign out, switch accounts, reset
      Sync or replace the link, or if your session expires or is revoked. Revoking access remotely
      can’t erase data already on a device.
    </p>
    <p>
      Locking does not clear your clipboard or browser history. When you choose a bookmark sharing
      destination, that service receives the URL you reviewed, even if you cancel there.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="disconnecting" tabindex="-1">Disconnecting</h2>
    <p>
      Send Tab commands stay in the receiving device’s queue for up to 28 days or 256 messages.
      Disconnecting the recipient clears its queue. Disconnecting a sender doesn’t recall messages.
    </p>
    <p>
      Sign out in Firefox and revoke AT Fire Sync at your AT provider. This stops future access once
      tokens expire; it does not erase existing snapshots, local profiles or service databases.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
    <h2 id="deletion" tabindex="-1">Deleting your account</h2>
    <p>
      In <a href="/settings/account#reset">Account → Reset &amp; deletion</a>, choose “Delete AT
      Fire Sync account”. Sign in again and type DELETE to remove your settings, device sessions,
      access grants and Sync diagnostics from this server. A hashed identifier is kept for 20
      minutes to block old sign-in attempts.
    </p>
    <p>
      You can also erase Firefox Sync snapshots and passkey backups from your personal Space.
      They’re kept by default. Your Atmosphere account and local Firefox data aren’t deleted.
      Contact your server operator about backups or if you can’t sign in.
    </p>
    <a class="back" href="#topics" @click="showTopics">Back to topics ↑</a>
  </article>
</template>

<style scoped>
.privacy {
  counter-reset: section;
  max-width: 40rem;
  overflow-wrap: anywhere;
  margin-block: clamp(2rem, 6vw, 5rem);
}
h1 {
  font-size: clamp(2.5rem, 6vw, 4rem);
}
.back {
  display: flex;
  align-items: center;
  min-height: 44px;
  width: fit-content;
  font-weight: 550;
  margin-top: 0.5rem;
  font-size: 0.94rem;
}
.back + :is(h2, h3) {
  margin-top: 0.75rem;
}
[id] {
  scroll-margin-top: 1rem;
}
:is(h2, h3)[id] {
  counter-increment: section;
}
:is(h2, h3)[id]::before,
.privacy-topics a::before {
  flex: none;
  display: inline-block;
  margin-inline-end: 0.65rem;
  color: var(--muted);
  font: 600 0.8rem/1.3 var(--sans);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0;
  content: counter(section, decimal-leading-zero) / '';
}
:target,
:is(h2, h3):target::before,
.back:is(:hover, :focus-visible, :active) {
  color: var(--focus);
}
h2 {
  font-size: 1.55rem;
  margin-top: 2rem;
}
h2:not(:first-of-type) {
  padding-top: 1.5rem;
  border-top: 1px solid var(--line);
}
h3 {
  margin-top: 1.6rem;
  font-size: 1.15rem;
  line-height: 1.3;
  letter-spacing: -0.02em;
}
.notice {
  padding: 0.8rem 1rem;
  border-inline-start: 3px solid var(--action-primary);
  background: var(--panel);
  color: var(--ink);
}
p {
  margin-top: 0.8rem;
  color: var(--muted);
  line-height: 1.68;
}
h1 + p {
  font-size: 1.2rem;
  text-wrap: pretty;
}
.privacy-topics {
  margin-block: 1.5rem;
  border: 1px solid var(--line);
  border-radius: 0.9rem;
  background: var(--panel);
}
:where(.privacy-topics) > summary {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: clamp(0.5rem, 2vw, 0.8rem);
  padding: 1rem clamp(0.75rem, 3vw, 1.1rem);
  list-style: none;
  border-radius: inherit;
  cursor: pointer;
  font: 650 1rem/1.35 var(--sans);
  color: var(--accent);
}
.privacy-topics > summary::-webkit-details-marker {
  display: none;
}
.privacy-topics > summary::after {
  content: '';
  width: 0.5rem;
  height: 0.5rem;
  margin-inline-end: 0.2rem;
  border: solid currentColor;
  border-width: 0 2px 2px 0;
  transform: translateY(-20%) rotate(45deg);
}
.privacy-topics[open] > summary::after {
  transform: translateY(20%) rotate(225deg);
}
.privacy-topics > summary:is(:hover, :focus-visible, :target),
.privacy-topics a:is(:hover, :focus-visible) {
  background: var(--soft);
}
.privacy-topics nav {
  counter-reset: topic;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 0.75rem;
  border-top: 1px solid var(--line);
  padding: 0.5rem 0.75rem;
  font: 550 0.93rem/1.35 var(--sans);
  overflow-wrap: anywhere;
}
@media (max-width: 23rem) {
  .privacy-topics nav {
    grid-template-columns: 1fr;
  }
}
.privacy-topics a {
  counter-increment: topic;
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 0.35rem;
  border-radius: 0.5rem;
  outline-offset: -2px;
}
.privacy-topics a::before {
  content: counter(topic, decimal-leading-zero) / '';
}
.privacy-topics[open] > summary {
  border-end-start-radius: 0;
  border-end-end-radius: 0;
}
.privacy-topics:has(summary:target),
.privacy-topics:focus-within {
  border-color: var(--accent);
}
.privacy-topics a:active,
.privacy-topics > summary:active {
  background: var(--line);
}
@media (prefers-reduced-motion: no-preference) {
  .privacy-topics > summary::after {
    transition: transform var(--motion-settle) var(--motion-ease);
  }
  .privacy-topics,
  .privacy-topics :is(a, summary),
  .back,
  :is(h2, h3)[id] {
    transition:
      background-color var(--motion-fast) var(--motion-ease),
      border-color var(--motion-fast) var(--motion-ease),
      color var(--motion-fast) var(--motion-ease);
  }
  .privacy-topics[open] nav,
  :is(h2, h3):target {
    animation: reveal var(--motion-settle) var(--motion-ease);
  }
  @keyframes reveal {
    from {
      opacity: 0.65;
      translate: 0 -3px;
    }
  }
}
@media (max-width: 42rem) {
  .privacy {
    margin-block: 1.15rem 2rem;
    font-size: 0.95rem;
  }
  h1 {
    font-size: 2rem;
  }
  h1 + p {
    font-size: 1rem;
  }
  p {
    margin-top: 0.55rem;
    line-height: 1.55;
  }
  h2 {
    margin-top: 1.25rem;
    font-size: 1.32rem;
    letter-spacing: -0.035em;
  }
  h2:not(:first-of-type) {
    padding-top: 1rem;
  }
  h3 {
    margin-top: 1rem;
    font-size: 1.08rem;
  }
  .back,
  .back + :is(h2, h3) {
    margin-top: 0.25rem;
  }
  .privacy-topics {
    margin-block: 1rem;
  }
  .privacy-topics > summary {
    padding-block: 0.75rem;
    font-size: 0.94rem;
  }
  .privacy-topics nav {
    padding: 0.3rem;
    column-gap: 0.25rem;
    font-size: 0.88rem;
  }
  .privacy-topics a {
    text-decoration: none;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
  }
}
</style>
