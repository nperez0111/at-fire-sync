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
              Create a passkey to unlock Sync with your device or password manager.
            </p>
            <button type="button" class="af-action" id="create-passkey" disabled>
              Create passkey
            </button>
            <p id="fallback-copy" hidden>
              <button type="button" class="af-small" id="download-backup">
                Download recovery key
              </button>{' '}
              Optional but recommended. Keep this unencrypted file private.
            </p>
          </div>
        )}
        <div id="manual-key">
          <p id="key-instructions">
            {linked
              ? 'Paste the recovery key you saved on your first device.'
              : 'Or use a recovery key instead.'}
          </p>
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
        </div>
        <output aria-live="polite"></output>
        <p>
          <a href="/reset">Forgot your recovery key?</a>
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
