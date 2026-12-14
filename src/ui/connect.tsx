import { Copy, newTab } from './controls.tsx'

export function connectAccount(linked: boolean, reset = false): string {
  return String(
    <div class="af-setup">
      <p class="af-kicker">AT Fire Sync / Account</p>
      <h1>Connect Firefox</h1>
      <div class="af-panel">
        {reset && <p>Reset complete. Set up Sync again, then reconnect your other devices.</p>}
        {linked ? (
          <button type="button" class="af-action" id="unlock-passkey" hidden>
            Unlock with passkey
          </button>
        ) : (
          <div id="enroll">
            <p id="enroll-info">
              Choose a device or password manager that supports passkey encryption (PRF).
            </p>
            <button type="button" class="af-action" id="create-passkey" disabled>
              Create passkey
            </button>
            <details id="fallback-copy" hidden>
              <summary>Save a backup (optional)</summary>
              <button type="button" class="af-small" id="download-backup">
                Download recovery key
              </button>{' '}
              Keep this unencrypted file private.
            </details>
          </div>
        )}
        <details id="manual-key">
          <summary>Use a recovery key instead</summary>
          <div class="af-row">
            <label for="recovery">Sync recovery key</label>
            {linked ? (
              ''
            ) : (
              <button type="button" class="af-small" id="generate">
                Generate a new recovery key
              </button>
            )}
          </div>
          <input
            id="recovery"
            type="password"
            autocomplete="off"
            required
            placeholder={linked ? 'Paste your saved key' : 'Paste your saved key or generate one'}
          />
          <div class="af-row">
            <button type="button" class="af-small" data-reveal="recovery">
              Show key
            </button>
            <Copy id="recovery" label="Copy key" />
          </div>
          <p id="af-generated" role="status"></p>
          <p class="af-note">
            {linked ? (
              'Use the same key on every device.'
            ) : (
              <>
                <strong>Save your recovery key privately.</strong> It unlocks Sync without a
                passkey.
              </>
            )}{' '}
            AT Fire Sync can’t recover it.
          </p>
          <button type="button" class="af-action" id="connect">
            Connect this profile
          </button>
          <p>
            <a href="/reset">Forgot your recovery key?</a>
          </p>
        </details>
        <output aria-live="polite"></output>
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
