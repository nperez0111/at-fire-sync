<template>
  <article class="privacy wrap">
    <h1>Privacy</h1>
    <p>
      Firefox encrypts sensitive records before sync. No third-party analytics or remote fonts are
      used.
    </p>
    <h2>Handle suggestions</h2>
    <p>
      As you type in the handle field, your browser sends search text to Bluesky’s public search
      service (public.api.bsky.app) and requests profile pictures from cdn.bsky.app. You can enter a
      full handle even if suggestions are unavailable.
    </p>
    <h2>Identity</h2>
    <p>
      AT Fire Sync uses AT Protocol OAuth to sign you in and request access to your Firefox Space.
      It stores authorization state, provider tokens, your identity, Firefox sessions, device
      details, a signing secret and a key fingerprint. A secure cookie keeps you signed in across
      browser restarts. On a shared computer, sign out from <a href="/settings">Account</a> when
      you’re done.
    </p>
    <h2>Storage</h2>
    <p>
      Sync temporarily stores batches locally and writes snapshots to your personal AT Space. Some
      metadata is unencrypted, including collection names and modification times. Your PDS controls
      access to the Space.
    </p>
    <h2>Diagnostics</h2>
    <p>
      The dashboard stores the last activity time per device, collection counts, payload sizes,
      timestamps and a short error category locally on the server. Service logs record request
      categories, status codes, latency and transfer sizes without record contents or account IDs.
    </p>
    <h2>Your key</h2>
    <p>
      The sign-in page generates your recovery key locally and passes it encrypted to Firefox. Trust
      the server as you would any provider of software handling secrets. Save the key privately and
      never share it. Until setup finishes, the same signed-in browser can reuse an encrypted draft
      for up to a year. After sign-in, an encrypted local copy is available for pairing and recovery
      for 15 minutes or until you sign out, whichever comes first.
    </p>
    <p>
      For each passkey, your browser encrypts a copy of the recovery key. Your personal Space stores
      that copy with the passkey name, credential ID and encryption parameters. Your passkey secret
      stays on your device or with your passkey provider. Removing the backup doesn’t delete the
      passkey.
    </p>
    <h2>Bookmark privacy</h2>
    <p>
      The bookmark manager decrypts and searches your library in this tab. It locks after 15
      minutes. Locking does not clear your clipboard or browser history. When you choose a sharing
      destination, that service receives the URL you reviewed, even if you cancel there.
    </p>
    <h2>Disconnecting</h2>
    <p>
      Send Tab commands stay in the receiving device’s queue for up to 28 days or 256 messages.
      Disconnecting the recipient clears its queue. Disconnecting a sender doesn’t recall messages.
    </p>
    <p>
      Sign out in Firefox and revoke AT Fire Sync at your AT provider. This stops future access once
      tokens expire; it does not erase existing snapshots, local profiles or service databases.
    </p>
    <h2>Deleting your account</h2>
    <p>
      In <a href="/settings">Account &amp; devices</a>, choose “Delete AT Fire Sync account”. Sign
      in again and type DELETE to remove your settings, device sessions, access grants and Sync
      diagnostics from this server. A hashed identifier is kept for 20 minutes to block old sign-in
      attempts.
    </p>
    <p>
      You can also erase Firefox Sync snapshots and passkey backups from your personal Space.
      They’re kept by default. Your Atmosphere account and local Firefox data aren’t deleted.
      Contact your server operator about backups or if you can’t sign in.
    </p>
  </article>
</template>

<style scoped>
.privacy {
  max-width: 40rem;
  margin-block: clamp(2rem, 6vw, 5rem);
}
h1 {
  font-size: clamp(2.5rem, 6vw, 4rem);
}
h2 {
  font-size: 1.55rem;
  margin-top: 2rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--line);
}
p {
  margin-top: 0.8rem;
  color: var(--muted);
}
h1 + p {
  font-size: 1.2rem;
  text-wrap: pretty;
}
</style>
