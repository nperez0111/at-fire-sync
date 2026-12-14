import { Copy, newTab } from './controls.tsx'

export function connectAccount(linked: boolean, reset = false): string {
  return String(
    <div class="af-setup">
      <p class="af-kicker">AT Fire Sync / Account</p>
      <h1>Connect Firefox</h1>
      <div class="af-panel">
        {linked && (
          <button type="button" class="af-action" id="unlock-passkey" hidden>
            Unlock with passkey
          </button>
        )}
        <p id="key-instructions">
          {reset
            ? 'Reset complete. Generate and save a new recovery key, then reconnect each device using that key.'
            : linked
              ? 'Paste the recovery key you saved on your first device.'
              : 'Generate a recovery key for your first device, or paste your saved key to sync an existing Firefox Space.'}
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
              <strong>Save this key privately before connecting.</strong> You’ll need it on every
              device.
            </>
          )}{' '}
          AT Fire Sync can’t recover it.
        </p>
        <button type="button" class="af-action" id="connect">
          Connect this profile
        </button>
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
