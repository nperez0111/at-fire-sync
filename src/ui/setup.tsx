import { SignInSteps, Value, type SetupProps } from './controls.tsx'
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
        <strong>Adding another device?</strong> Start fresh here too. Have your saved recovery key
        handy.
      </p>
    </>
  )
}

function Configure({ origin }: SetupProps) {
  return (
    <>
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
    </>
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
          Stop before signing in. Check the <a href="#configure">String preference</a> in the fresh
          desktop profile, restart Firefox and start sign-in again from Settings → Sync. Opening the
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
          Check your password manager and backups. AT Fire Sync can’t restore your key. Keep working
          profiles intact and back up their local data. A new key cannot decrypt old data.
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
    </div>,
  )
}
