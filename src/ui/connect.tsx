import { Copy, newTab } from './controls.tsx'
import { KeyFile } from './key-file.tsx'

export function connectAccount(
  username: string,
  linked: boolean,
  reset: boolean,
  binding: string,
  draftKey?: string,
): string {
  const form = (
    <form id="key-form" method="post" data-account-binding={binding} data-draft-key={draftKey}>
      {!linked && (
        <p>
          This key unlocks your synced data on other devices. Save it as the password for AT Fire
          Sync in your password manager, or download a copy.
        </p>
      )}
      <label for="username">Atmosphere account</label>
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
            Download key
          </button>
        )}
      </div>
      <KeyFile compare={!linked} />
      {!linked && (
        <div id="af-generated">
          <p class="af-note">
            Keep your key private. The downloaded file isn’t encrypted. We can’t recover a lost key
            for you.
          </p>
          <label>
            <input id="key-saved" type="checkbox" required autocomplete="off" />
            I’ve saved my recovery key.
          </label>
        </div>
      )}
      <p>
        <button type="submit" class="af-action" id="key-submit" disabled={!linked}>
          Connect this profile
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
        {reset && <p>Sync has been reset. Replace your old key with this one.</p>}
        {linked ? (
          <>
            <button type="button" class="af-action" id="use-local-key" hidden>
              Use the key unlocked in this browser
            </button>
            <button type="button" class="af-action" id="unlock-passkey" hidden>
              Unlock with passkey
            </button>
            <details id="manual-key">
              <summary>Use your recovery key instead</summary>
              {form}
            </details>
          </>
        ) : (
          form
        )}
        <output aria-live="polite"></output>
        <p id="use-existing" hidden>
          <a href="/connect">Continue with your existing recovery key</a>
        </p>
        <p id="profile-help" hidden>
          <a href="/setup#profile-limit" {...newTab}>
            Seeing “Account limit reached for this profile”? ↗
          </a>
        </p>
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
