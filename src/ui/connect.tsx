import { Copy, newTab } from './controls.tsx'

export function connectAccount(username: string, linked: boolean, reset: boolean): string {
  const form = (
    <form id="key-form" method="post">
      {!linked && (
        <p>
          Save this key as the password for AT Fire Sync in your password manager. If it doesn’t
          offer to save it, copy it manually or download a private backup.
        </p>
      )}
      <label for="username">AT account</label>
      <input id="username" name="username" autocomplete="username" value={username} readonly />
      <label for="recovery">Sync recovery key</label>
      <input
        id="recovery"
        type="password"
        required
        autocomplete={linked ? 'current-password' : 'new-password'}
        placeholder={linked ? 'Autofill or paste your saved key' : ''}
      />
      <div class="af-row">
        <button type="button" class="af-small" data-reveal="recovery">
          Show key
        </button>
        <Copy id="recovery" label="Copy key" />
        {!linked && (
          <button type="button" class="af-small" id="download-backup">
            Download
          </button>
        )}
      </div>
      {!linked && (
        <div id="af-generated">
          <p class="af-note">
            Downloads are unencrypted. Keep your key private. We can’t recover it.
          </p>
          <label>
            <input id="key-saved" type="checkbox" required autocomplete="off" />
            I’ve saved my recovery key.
          </label>
        </div>
      )}
      <p>
        <button type="submit" class="af-action" id="key-submit" disabled={!linked}>
          {linked ? 'Connect this profile' : 'Continue'}
        </button>
      </p>
      {linked && (
        <p>
          <a href="/reset">Forgot your recovery key?</a>
        </p>
      )}
    </form>
  )
  return String(
    <div class="af-setup">
      <p class="af-kicker">AT Fire Sync / Account</p>
      <h1>{linked ? 'Connect Firefox' : 'Save your recovery key'}</h1>
      <div class="af-panel">
        {reset && <p>Reset complete. Replace your old saved key with this new one.</p>}
        {linked ? (
          <>
            <button type="button" class="af-action" id="unlock-passkey" hidden>
              Unlock with passkey
            </button>
            <details id="manual-key">
              <summary>Use a recovery key instead</summary>
              {form}
            </details>
          </>
        ) : (
          <>
            {form}
            <div id="enroll" hidden>
              <p id="enroll-info">
                Add a passkey for faster unlocking on your other devices. Choose a provider with
                passkey encryption (PRF). You can also add one later in Settings.
              </p>
              <div class="af-row">
                <button type="button" class="af-action" id="create-passkey">
                  Create passkey
                </button>
                <button type="button" class="af-small" id="skip-passkey">
                  Skip and connect
                </button>
              </div>
              <p>
                <button type="button" class="af-small" id="review-key">
                  Review recovery key
                </button>
              </p>
            </div>
          </>
        )}
        <output aria-live="polite"></output>
        <p id="view-account" hidden>
          <a href="/settings">View account &amp; devices →</a>
        </p>
      </div>
      <p>
        <a href="/setup" {...newTab}>
          Setup guide ↗
        </a>
      </p>
      <script type="module" src="/signin.js"></script>
    </div>,
  )
}
