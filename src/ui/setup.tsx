import { newTab, SignInSteps, Value, type SetupProps } from './controls.tsx'
import { IOSSetup, AndroidSetup } from './mobile.tsx'
export { connectAccount } from './connect.tsx'

export const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

function Configure({ origin }: SetupProps) {
  return (
    <>
      <p>
        Use your current Firefox profile. You’ll need an AT account that supports personal Spaces.
      </p>
      <p class="af-note">
        <strong>Already signed in to Mozilla?</strong> Sync now to bring this computer up to date,
        then sign out from the Firefox menu. Keep your bookmarks, passwords and other data on this
        device. Leave any option to delete local data unchecked.
      </p>
      <ol>
        <li>
          Open this address in a new tab and accept the warning if prompted.
          <Value id="config" text="about:config" />
        </li>
        <li>
          Search for this preference:
          <Value id="pref" text="identity.fxaccounts.autoconfig.uri" />
        </li>
        <li>
          Click the pencil to edit. If the preference is missing, select <strong>String</strong> and
          click <strong>+</strong>. Paste this address and press <strong>Enter</strong> to save:
          <Value id="account" text={origin} />
        </li>
      </ol>
      <p class="af-note">Use the address exactly as shown, without a trailing slash.</p>
    </>
  )
}

function AdditionalDevice({ origin }: SetupProps) {
  return (
    <section id="add" class="af-panel" tabIndex={-1}>
      <h2>Pair a mobile device by QR code</h2>
      <p>Unlock Sync on your computer without typing a key on the phone.</p>
      <ol>
        <li>
          Set the custom account address in Firefox for <a href="#ios">iOS</a> or{' '}
          <a href="#android">Android</a>. Choose the QR scanner in Firefox’s sign-in screen (
          <strong>Ready to Scan</strong> on iOS). If it’s missing, use manual sign-in.
        </li>
        <li>
          On your computer, open{' '}
          <a href="/pair" {...newTab}>
            {origin}/pair
          </a>
          . If prompted, sign in with the same AT account and unlock Sync.
        </li>
        <li>
          Scan the code in Firefox. Approve on the computer only if both numbers match, then finish
          signing in on your phone.
        </li>
      </ol>
      <a class="af-action" href="/pair" {...newTab}>
        Show QR code on this computer ↗
      </a>
      <p class="af-note">
        For another computer, follow the <a href="#configure">desktop guide</a> and use a passkey or
        recovery key. For manual phone setup, choose <a href="#ios">iOS</a> or{' '}
        <a href="#android">Android</a>.
      </p>
    </section>
  )
}

function SignIn({ origin }: SetupProps) {
  return (
    <>
      <ol>
        <li>
          Open <strong>☰ → Settings → Sync</strong> and choose <strong>Sign in</strong>. Check that
          the page opens at <strong>{origin}</strong>.
        </li>
        <SignInSteps />
      </ol>
      <p class="af-note">
        Choose <strong>Connect this profile</strong>, then check Settings → Sync. Add a test
        bookmark and use <strong>Sync Now</strong> on both devices to verify it arrives.
      </p>
    </>
  )
}

function DesktopHelp() {
  return (
    <>
      <h2 class="af-help">Troubleshooting</h2>
      <details>
        <summary>Firefox opens Mozilla or doesn’t respond</summary>
        <p>
          Stop before signing in. Check the <a href="#configure">about:config preference</a> in your
          current profile, restart Firefox and start sign-in again from Settings → Sync. Opening the
          account URL directly skips Firefox’s setup.
        </p>
      </details>
      <details>
        <summary>Bookmarks are missing</summary>
        <p>
          Check that you used the same AT account and recovery key on both devices and granted
          Spaces access. If the session expired, sign in again. Confirm your AT provider supports
          personal Spaces. Enable bookmarks in Sync settings, try Sync Now and check{' '}
          <code>about:sync-log</code> for errors.
        </p>
      </details>
      <details>
        <summary>I lost my recovery key</summary>
        <p>
          Use a passkey in <a href="/settings">Settings</a> → Passkeys &amp; recovery to view your
          key. Otherwise check your password manager and backups. Keep working profiles intact and
          back up their local data. A new key cannot decrypt old data. If you need to start over,{' '}
          <a href="/signin">sign in</a> and choose “Forgot your recovery key?”. Reset permanently
          deletes synced data and disconnects all devices on this server.
        </p>
      </details>
    </>
  )
}

export function setup(origin: string): string {
  const steps = [
    {
      id: 'configure',
      label: 'Firefox',
      title: 'Point Firefox to AT Fire Sync',
      body: <Configure origin={origin} />,
    },
    {
      id: 'signin',
      label: 'Connect',
      title: 'Sign in from Firefox',
      body: <SignIn origin={origin} />,
    },
  ]
  return String(
    <div class="af-setup" data-wizard>
      <p class="af-kicker">AT Fire Sync / Setup</p>
      <h1>Set up Firefox Sync</h1>
      <div class="af-devices" role="group" aria-label="Choose your device">
        <a href="#configure">Desktop</a>
        <a href="#ios">iPhone / iPad</a>
        <a href="#android">Android</a>
        <a href="#add">Add a device</a>
      </div>
      <AndroidSetup origin={origin} />
      <div data-desktop>
        <nav aria-label="Setup steps">
          {steps.map(({ id, label }, i) => (
            <a href={'#' + id}>
              <span>{i + 1}</span>
              {label}
            </a>
          ))}
        </nav>
        {steps.map(({ id, title, body }, i) => {
          const previous = steps[i - 1]
          const next = steps[i + 1]
          return (
            <section class="af-panel" id={id} tabIndex={-1}>
              <h2>{title}</h2>
              {body}
              <div class="af-row">
                {previous && <a href={'#' + previous.id}>← Back</a>}
                {next && (
                  <a class="af-action" href={'#' + next.id}>
                    Continue to sign-in →
                  </a>
                )}
              </div>
            </section>
          )
        })}
        <DesktopHelp />
      </div>
      <IOSSetup origin={origin} />
      <AdditionalDevice origin={origin} />
    </div>,
  )
}
