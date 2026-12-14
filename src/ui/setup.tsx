import { newTab, SignInSteps, Value, type SetupProps } from './controls.tsx'
import { IOSSetup, AndroidSetup } from './mobile.tsx'
export { connectAccount } from './connect.tsx'

export const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

function Profile({ origin }: SetupProps) {
  return (
    <>
      <p>
        Use Firefox desktop and an AT account on a server that supports personal Spaces. A fresh
        profile keeps your existing bookmarks and passwords separate.
      </p>
      <ol>
        <li>
          Open this address in a new Firefox tab:
          <Value id="profiles" text="about:profiles" />
        </li>
        <li>
          Choose <strong>Create a New Profile</strong>. Name it “AT Fire Sync” and finish the
          wizard.
        </li>
        <li>
          Under AT Fire Sync, choose <strong>Launch profile in new browser</strong>. Open this guide
          there to continue:
          <Value id="resume" text={origin + '/setup#configure'} />
        </li>
      </ol>
      <p class="af-note">
        Already syncing? <a href="#add">Add another device</a> with your saved recovery key.
      </p>
    </>
  )
}

function Configure({ origin }: SetupProps) {
  const config = `user_pref("identity.fxaccounts.autoconfig.uri", ${JSON.stringify(origin)});\n`
  return (
    <>
      <p>
        Download a settings file for the new profile. It sets only the account address to{' '}
        <strong>{origin}</strong>.
      </p>
      <a
        class="af-action"
        download="user.js"
        href={'data:text/plain;charset=utf-8,' + encodeURIComponent(config)}
      >
        Download user.js
      </a>
      <ol>
        <li>
          Open <code>about:profiles</code>. Under AT Fire Sync, open the{' '}
          <strong>Root Directory</strong> <span id="folder-action"></span> (not the Local
          Directory).
        </li>
        <li>
          Quit Firefox completely. Move the download into that folder as <code>user.js</code>. If
          that file already exists, use manual setup below instead of replacing it.
        </li>
        <li>
          Relaunch the AT Fire Sync profile. Firefox reads this file at every startup. To undo,
          remove the file while Firefox is closed, then restart and reset the preference below.
        </li>
      </ol>
      <details>
        <summary>Set the address manually with about:config</summary>
        <ol>
          <li>
            In the new profile, open this address in another tab and accept the warning:
            <Value id="config" text="about:config" />
          </li>
          <li>
            Search for this exact preference:
            <Value id="pref" text="identity.fxaccounts.autoconfig.uri" />
          </li>
          <li>
            Click the pencil to edit. If missing, select <strong>String</strong> and click{' '}
            <strong>+</strong>. Paste this account address and click the checkmark:
            <Value id="account" text={origin} />
          </li>
        </ol>
        <p class="af-note">Use the account address exactly as shown, without a trailing slash.</p>
      </details>
    </>
  )
}

function AdditionalDevice({ origin }: SetupProps) {
  return (
    <section id="add" class="af-panel" tabIndex={-1}>
      <h2>Pair an iPhone by QR code</h2>
      <p>Keep your saved key on your computer. You won’t need to type it on the phone.</p>
      <ol>
        <li>
          On your iPhone, follow the first two steps in the <a href="#ios">iOS guide</a> to set the
          account address. In Firefox Settings, choose <strong>Ready to Scan</strong>.
        </li>
        <li>
          On your computer, open{' '}
          <a href="/pair" {...newTab}>
            {origin}/pair
          </a>
          , sign in with the same AT account and paste your saved recovery key.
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
        For another computer, start with a <a href="#profile">fresh profile</a> and paste your saved
        key at sign-in. For manual phone setup, choose <a href="#ios">iOS</a> or{' '}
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
          Open <strong>☰ → Settings → Sync</strong> in your new profile and choose{' '}
          <strong>Sign in</strong>. Check that the page opens at <strong>{origin}</strong>.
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
          Stop before signing in. Check the <a href="#configure">manual setup preference</a> in the
          fresh desktop profile, restart Firefox and start sign-in again from Settings → Sync.
          Opening the account URL directly skips Firefox’s setup.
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
          Check your password manager and backups. AT Fire Sync can’t restore your key. Keep working
          profiles intact and back up their local data. A new key cannot decrypt old data. If you
          need to start over, <a href="/signin">sign in</a> and choose “Forgot your recovery key?”.
          Reset permanently deletes synced data and disconnects all devices on this server.
        </p>
      </details>
    </>
  )
}

export function setup(origin: string): string {
  const steps = [
    {
      id: 'profile',
      label: 'Profile',
      title: 'Start with a fresh profile',
      body: <Profile origin={origin} />,
    },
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
        <a href="#profile">Desktop</a>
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
                    {i === 0 ? 'Configure Firefox' : 'Continue to sign-in'} →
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
