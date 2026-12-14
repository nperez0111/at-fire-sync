import { asset } from './assets.ts'
import { KeyFile } from './key-file.tsx'

export function verification(checksum: string, binding: string) {
  return String(
    <section class="sheet security" data-account-binding={binding}>
      <link rel="stylesheet" href={asset('dashboard.css')} />
      <a href="/settings">← Account overview</a>
      <h1>Passkeys &amp; recovery</h1>
      <p>
        Add a passkey to unlock Sync without typing your recovery key each time. Your browser saves
        an encrypted copy of the key in your Space. Keep the original as a backup.
      </p>
      <section>
        <h2>Passkeys</h2>
        <p id="passkey-info" role="status">
          Checking your Space…
        </p>
        <fieldset id="passkey-controls">
          <ul id="passkey-list"></ul>
          <button type="button" id="add-passkey" hidden>
            Add passkey
          </button>
          <button type="button" id="retry-passkeys" hidden>
            Try again
          </button>
        </fieldset>
        <p id="passkey-result" role="status"></p>
      </section>
      <details id="recovery-options">
        <summary>Recovery key options</summary>
        <div id="key-access" hidden>
          <p id="key-help"></p>
          <button type="button" id="reveal-key">
            Show recovery key
          </button>
          <div id="key-preview" hidden>
            <code id="revealed-key"></code>
            <p>Hidden automatically after 60 seconds. The downloaded file is not encrypted.</p>
            <button type="button" id="download-key">
              Download key
            </button>
            <button type="button" id="hide-key">
              Hide key
            </button>
          </div>
          <p id="key-result" role="status"></p>
        </div>
        <p>Check that your saved key matches this account without sending it anywhere.</p>
        <label for="backup">Saved recovery key</label>
        <input
          id="backup"
          type="password"
          autocomplete="off"
          spellcheck={false}
          autocapitalize="off"
        />
        <KeyFile />
        <button type="button" id="verify" data-checksum={checksum}>
          Check key locally
        </button>
        <p role="status" id="verdict"></p>
      </details>
      <dialog id="passkey-editor" aria-labelledby="editor-title">
        <h2 id="editor-title"></h2>
        <p id="editor-info"></p>
        <form id="passkey-form" autocomplete="off">
          <fieldset id="editor-fields">
            <div id="name-field">
              <label for="passkey-name">Passkey name</label>
              <input id="passkey-name" placeholder="e.g. Personal laptop" maxlength={48} />
            </div>
            <details id="auth-field">
              <summary>Use a recovery key instead</summary>
              <label for="passkey-key">Recovery key</label>
              <input
                id="passkey-key"
                type="password"
                autocomplete="off"
                spellcheck={false}
                autocapitalize="off"
              />
            </details>
            <p id="editor-result" role="status"></p>
            <button type="submit" id="save-passkey"></button>
            <button type="button" id="cancel-passkey">
              Cancel
            </button>
          </fieldset>
        </form>
      </dialog>
      <script type="module" src="/verify.js"></script>
    </section>,
  )
}
