import { newTab, SignInSteps, Value, type SetupProps } from './controls.tsx'
import { IOSSetup, AndroidSetup } from './mobile.tsx'

export const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

type GuideProps = SetupProps & { platform: 'configure' | 'ios' | 'android' }

function Configure({ origin, platform }: GuideProps) {
  return (
    <>
      <p>
        You’ll need an Atmosphere account that supports personal Spaces. Start with Firefox signed
        out.
      </p>
      <p class="af-note">
        <strong>Already signed in to Mozilla?</strong> Sync now, then sign out in Firefox. Keep your
        bookmarks and passwords on this device. Leave any option to delete local data unchecked.
      </p>
      {platform === 'configure' && (
        <ol>
          <li>
            In your current Firefox profile, open a new tab. Paste this into the address bar, press{' '}
            <strong>Enter</strong> and accept the warning if asked.
            <Value id="config" text="about:config" />
          </li>
          <li>
            Search for this preference:
            <Value id="pref" text="identity.fxaccounts.autoconfig.uri" />
          </li>
          <li>
            Click the pencil to edit. If the preference is missing, choose <strong>String</strong>{' '}
            and click <strong>+</strong>.
          </li>
          <li>
            Paste this address exactly as shown, without a slash at the end. Press{' '}
            <strong>Enter</strong> to save.
            <Value id="account" text={origin} />
          </li>
        </ol>
      )}
      {platform === 'ios' && <IOSSetup origin={origin} />}
      {platform === 'android' && <AndroidSetup origin={origin} />}
    </>
  )
}

function AdditionalDevice({ origin }: SetupProps) {
  return (
    <section id="add" class="af-panel" tabIndex={-1} aria-labelledby="add-title">
      <h2 id="add-title">Pair a mobile device by QR code</h2>
      <p>Unlock Sync on your computer without typing a key on the phone.</p>
      <ol>
        <li>
          Set the custom account address in Firefox for <a href="#ios">iPhone or iPad</a> or{' '}
          <a href="#android">Android</a>. Choose the QR scanner in Firefox’s sign-in screen (
          <strong>Ready to Scan</strong> on iOS). If it’s missing, use manual sign-in.
        </li>
        <li>
          On your computer, open{' '}
          <a href="/pair" {...newTab}>
            {origin}/pair
          </a>
          . If prompted, sign in with the same Atmosphere account and unlock Sync.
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
        recovery key. Already set the address? Sign in manually on{' '}
        <a href="#ios-signin">iPhone or iPad</a> or <a href="#android-signin">Android</a>.
      </p>
    </section>
  )
}

function SignIn({ origin, platform }: GuideProps) {
  return (
    <>
      {platform !== 'configure' && (
        <p class="af-note">
          <strong>Already syncing on a computer?</strong> You can <a href="#add">pair by QR code</a>{' '}
          instead of entering your key here.
        </p>
      )}
      <ol>
        <li>
          {platform === 'configure' && (
            <>
              Open <strong>Menu → Settings → Sync</strong> and choose <strong>Sign in</strong>.
            </>
          )}
          {platform === 'ios' && (
            <>
              In Firefox Settings, tap <strong>Sign in</strong>, then{' '}
              <strong>Use Email Instead</strong>.
            </>
          )}
          {platform === 'android' && (
            <>
              Open Firefox and tap <strong>Menu → Sign in</strong>.
            </>
          )}
        </li>
        <SignInSteps origin={origin} />
      </ol>
    </>
  )
}

function CheckSync({ platform }: Pick<GuideProps, 'platform'>) {
  return (
    <>
      <ol>
        <li>
          {platform === 'configure' && (
            <>
              Open <strong>Menu → Settings → Sync</strong> and look for your account.
            </>
          )}
          {platform === 'ios' && (
            <>
              Open <strong>Menu → Settings</strong> in Firefox and look for your account.
            </>
          )}
          {platform === 'android' && (
            <>
              Open <strong>Menu → your handle</strong> and check the time under{' '}
              <strong>Sync now</strong>.
            </>
          )}
        </li>
        <li>Turn on bookmark sync on both devices. Save a new bookmark on one of them.</li>
        <li>
          Choose <strong>Sync Now</strong> on both devices. When the bookmark appears on the other
          device, you’re all set.
        </li>
      </ol>
      <p class="af-note">
        Only one device so far? <a href="#add">Add a phone or tablet</a> or open the{' '}
        <a href="#configure">desktop guide</a> on another computer.
      </p>
    </>
  )
}

function Help({ platform }: Pick<GuideProps, 'platform'>) {
  return (
    <>
      <h2 class="af-help">Troubleshooting</h2>
      {platform !== 'configure' && (
        <details>
          <summary>
            {platform === 'ios' ? 'Advanced Sync Settings' : 'Sync Debug'} is missing
          </summary>
          <p>
            Make sure you’re signed out of Firefox.{' '}
            {platform === 'ios'
              ? 'Tap the Firefox version row five times in Settings, then scroll back up.'
              : 'Open About Firefox, tap the Firefox logo repeatedly, then return to the top of Settings.'}{' '}
            If the option still doesn’t appear, try <a href="#configure">desktop setup</a>.
          </p>
        </details>
      )}
      <details>
        <summary>Firefox opens Mozilla or doesn’t respond</summary>
        <p>
          Stop before signing in. Check the <a href={'#' + platform}>account address</a>.{' '}
          {platform === 'ios' && 'Only Use Custom FxA Content Server should be on. '}
          {platform === 'android' && 'Leave Sync and Push empty and React off. Tap Stop Firefox. '}
          Restart Firefox and{' '}
          <a href={platform === 'configure' ? '#signin' : `#${platform}-signin`}>
            sign in from Firefox
          </a>
          . Opening the address in a tab won’t connect your account.
        </p>
      </details>
      <details>
        <summary>Bookmarks are missing</summary>
        <p>
          Check that you used the same Atmosphere account and recovery key on both devices and
          granted Spaces access. If the session expired, sign in again. Confirm your AT provider
          supports personal Spaces. Enable bookmarks in Sync settings and try Sync Now on both
          devices.
          {platform === 'configure' && (
            <>
              {' '}
              Check <code>about:sync-log</code> for errors.
            </>
          )}
        </p>
      </details>
      {platform === 'ios' && (
        <details>
          <summary>Restore Firefox defaults</summary>
          <p>
            Sign out in Firefox Settings. Open Advanced Sync Settings again, clear the custom URI
            and turn off Use Custom FxA Content Server. Leave all four switches off. Return to
            Settings and restart Firefox. This doesn’t erase your Space or revoke access at your AT
            provider.
          </p>
        </details>
      )}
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

function Guide({ platform, origin }: GuideProps) {
  const prefix = platform === 'configure' ? '' : platform + '-'
  const device = { configure: 'Desktop', ios: 'iPhone / iPad', android: 'Android' }[platform]
  const steps = [
    {
      id: platform,
      label: 'Settings',
      title: 'Set the server address',
      body: <Configure platform={platform} origin={origin} />,
      action: 'Continue to sign-in →',
    },
    {
      id: prefix + 'signin',
      label: 'Sign in',
      title: 'Sign in from Firefox',
      body: <SignIn platform={platform} origin={origin} />,
      action: 'Check Sync →',
    },
    {
      id: prefix + 'check',
      label: 'Check Sync',
      title: 'Try a test bookmark',
      body: <CheckSync platform={platform} />,
    },
  ]
  return (
    <div data-guide={platform}>
      <noscript>
        <h2>{device}</h2>
      </noscript>
      <nav aria-label={`${device} setup steps`}>
        {steps.map(({ id, label }, i) => (
          <a href={'#' + id}>
            <span>{i + 1}</span>
            {label}
          </a>
        ))}
      </nav>
      {steps.map(({ id, title, body, action }, i) => {
        const previous = steps[i - 1]
        const next = steps[i + 1]
        return (
          <section class="af-panel" id={id} tabIndex={-1} aria-labelledby={`${id}-title`}>
            <h2 id={`${id}-title`}>
              <span class="sr-only">
                {device}, step {i + 1} of {steps.length}:{' '}
              </span>
              {title}
            </h2>
            {body}
            <div class="af-row">
              {previous && <a href={'#' + previous.id}>← Back</a>}
              {next && (
                <a class="af-action" href={'#' + next.id}>
                  {action}
                </a>
              )}
            </div>
          </section>
        )
      })}
      <Help platform={platform} />
    </div>
  )
}

export function setup(origin: string): string {
  const address = origin.replace(/\/+$/, '')
  return String(
    <div class="af-setup" data-wizard>
      <h1>Set up Firefox</h1>
      <div class="af-devices" role="group" aria-label="Choose your device">
        <a href="#configure">Desktop</a>
        <a href="#ios">iPhone / iPad</a>
        <a href="#android">Android</a>
        <a href="#add">Add a device</a>
      </div>
      <Guide platform="configure" origin={address} />
      <Guide platform="ios" origin={address} />
      <Guide platform="android" origin={address} />
      <div data-guide="add">
        <AdditionalDevice origin={address} />
      </div>
    </div>,
  )
}
