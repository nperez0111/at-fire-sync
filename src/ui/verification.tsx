export function verification(checksum: string) {
  return String(
    <section class="sheet">
      <a href="/settings">← Account overview</a>
      <h1>Passkeys &amp; recovery</h1>
      <p>
        A passkey lets you unlock Sync after AT sign-in. Your browser encrypts a copy of your
        recovery key for your personal Space. Keep the original in case your passkey is unavailable.
      </p>
      <label for="backup">Recovery key</label>
      <input
        id="backup"
        type="password"
        autocomplete="off"
        spellcheck={false}
        autocapitalize="off"
      />
      <button type="button" id="verify" data-checksum={checksum}>
        Check key locally
      </button>
      <p role="status" id="verdict"></p>
      <h2>Passkey</h2>
      <p id="passkey-info" role="status">
        Checking your Space…
      </p>
      <button type="button" id="add-passkey" hidden>
        Create passkey
      </button>
      <button type="button" id="test-passkey" hidden>
        Test passkey
      </button>
      <button type="button" id="remove-passkey" hidden>
        Remove encrypted backup
      </button>
      <p id="passkey-result" role="status"></p>
      <script type="module" src="/verify.js"></script>
    </section>,
  )
}
