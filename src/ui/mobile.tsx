import { SignInSteps, Value, type SetupProps } from './controls.tsx'

export function AndroidSetup({ origin }: { origin: string }) {
  return (
    <details id="android">
      <summary>Firefox for Android (untested)</summary>
      <p>
        While signed out, open <strong>Settings → About Firefox</strong>. Tap the Firefox logo until
        the debug menu is enabled. Return to Settings and look for the custom account server option.
        Menu names vary by version.
      </p>
      <Value id="android-account" text={origin} />
      <p>
        Try this account address, then start sign-in from Firefox Settings. Stop if the sign-in page
        opens at another address. We haven’t tested Android sign-in or sync.
      </p>
    </details>
  )
}

export function IOSSetup({ origin }: SetupProps) {
  return (
    <section id="ios" class="af-panel" tabIndex={-1}>
      <h2>Set up Sync on iPhone or iPad</h2>
      <p class="af-note">
        Start with Firefox signed out and an AT account that supports personal Spaces. If you
        already use AT Fire Sync, have your saved recovery key handy.
      </p>
      <h3>Reveal the hidden settings</h3>
      <p>
        While signed out, open <strong>☰ → Settings</strong>. Scroll down and tap the{' '}
        <strong>Firefox version</strong> row <strong>5 times</strong>. Scroll back up and open{' '}
        <strong>Advanced Sync Settings</strong>.
      </p>
      <h3>Set the account address</h3>
      <p>
        Enable only the content server switch. Paste the address below into the URI field exactly as
        shown, without a trailing slash.
      </p>
      <div class="af-settings">
        <div>
          Use Custom FxA Content Server <b>On</b>
        </div>
        <div>
          Other 3 switches <b>Off</b>
        </div>
        <strong>Custom Account Content Server URI</strong>
        <Value id="ios-account" text={origin.replace(/\/+$/, '')} />
      </div>
      <p>Go back to the main Firefox Settings screen to leave Advanced Sync Settings.</p>
      <h3>Sign in from Firefox</h3>
      <p>
        Already syncing? Open <a href="/pair">/pair</a> on your computer, sign in and paste your
        saved key there. In Firefox on your phone choose <strong>Ready to Scan</strong>, scan the
        code, compare both numbers and approve on your computer. Finish on your phone.
      </p>
      <p>
        For manual setup, return to Firefox Settings and tap <strong>Sign in</strong>. Choose{' '}
        <strong>Use Email Instead</strong>. Check that the page opens at <strong>{origin}</strong>{' '}
        before entering your AT handle.
      </p>
      <ul>
        <SignInSteps />
      </ul>
      <p>
        Tap <strong>Connect this profile</strong>. Check Firefox Settings for your account.
      </p>
      <h3>Try one bookmark</h3>
      <p>
        Enable bookmark sync on both devices. Save a bookmark on one, run <strong>Sync Now</strong>{' '}
        on both and look for it on the other device.
      </p>
      <h2 class="af-help">Troubleshooting</h2>
      <details>
        <summary>Advanced Sync Settings is missing</summary>
        <p>
          Check that Firefox is signed out, tap the version row five times and scroll back up. If
          the option still isn’t there, your build may not expose it. Use desktop setup instead.
        </p>
      </details>
      <details>
        <summary>Mozilla opens or sign-in stalls</summary>
        <p>
          Stop before entering any secrets. Check the URI and all four switches, restart Firefox and
          retry from Settings using email. Opening the address in a tab skips Firefox’s sign-in
          flow.
        </p>
      </details>
      <details>
        <summary>The bookmark is missing</summary>
        <p>
          Check the AT identity and saved key on both devices. Confirm you granted Spaces access.
          Check bookmark sync on both devices and keep any working profile intact.
        </p>
      </details>
      <details>
        <summary>Restore Firefox defaults</summary>
        <p>
          Sign out in Firefox Settings. Reveal Advanced Sync Settings again, clear the custom URI
          and turn off Use Custom FxA Content Server. Leave all four switches off. Return to
          Settings and restart Firefox. This doesn’t erase your Space or revoke access at your AT
          provider.
        </p>
      </details>
      <div class="af-row">
        <a href="#profile">← Back to desktop setup</a>
      </div>
    </section>
  )
}
