export function verification(checksum: string) {
  return String(
    <section class="sheet">
      <a href="/settings">← Account overview</a>
      <h1>Verify saved key</h1>
      <p>
        Check that your backup matches the key you used to connect Firefox. This check runs in your
        browser and doesn’t change your account.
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
        Check key
      </button>
      <p role="status" id="verdict"></p>
      <script type="module" src="/verify.js"></script>
    </section>,
  )
}
