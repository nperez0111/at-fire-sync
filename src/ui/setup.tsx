import { GuideImage, newTab, SignInSteps, Value, type SetupProps } from './controls.tsx'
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
        {platform === 'android'
          ? 'Firefox normally sends you to Mozilla to sign in. You’ll change one setting so it opens AT Fire Sync instead. You’ll need a Bluesky or other Atmosphere account that supports personal Spaces.'
          : 'You’ll need an Atmosphere account that supports personal Spaces. Start with Firefox signed out.'}
      </p>
      <p class="af-note">
        <strong>Already signed in to Mozilla?</strong>{' '}
        {platform === 'android'
          ? 'In Firefox, tap the three dots (⋮), then your account name. Tap Sync now. When it finishes, tap Sign out.'
          : 'Sync now, then sign out in Firefox.'}{' '}
        Keep your bookmarks and passwords on this device. Leave any option to delete local data
        unchecked.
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
            Click the pencil on the right to edit the setting.
            <GuideImage file="desktop-edit.svg" width={320} height={112} />
            <details>
              <summary>I see a plus sign instead of a pencil</summary>
              Choose <strong>String</strong> and click <strong>+</strong> to add the setting.
              <GuideImage file="desktop-add.svg" width={320} height={96} />
            </details>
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
              Open <strong>Menu → Settings → Sync</strong> and choose{' '}
              <strong>Sign in to sync</strong>.
              <GuideImage file="desktop-signin.svg" width={320} height={112} />
            </>
          )}
          {platform === 'ios' && (
            <>
              In Firefox Settings, tap <strong>Sync and Save Data</strong>.
              <GuideImage file="ios-signin.svg" width={360} height={90} />
            </>
          )}
          {platform === 'android' && (
            <>
              In Firefox, tap the <strong>three dots (⋮)</strong>, then <strong>Sign in</strong>.
              <GuideImage file="android-menu.webp" width={532} height={271} />
            </>
          )}
        </li>
        {platform === 'ios' && (
          <li>
            Below “Ready to Scan,” tap <strong>Use Email Instead</strong>. You’ll use your
            Atmosphere handle, even though the button says “Email.”
            <GuideImage file="ios-email.svg" width={360} height={122} />
          </li>
        )}
        {platform !== 'configure' && (
          <li>
            Look for the fox in a helmet and <strong>AT Fire Sync</strong> above “Sign in to
            Firefox.” If Mozilla asks for your email, go back and{' '}
            <a href={'#' + platform}>check the account address</a> before signing in.
            <GuideImage file="mobile-connect.webp" width={532} height={347} />
          </li>
        )}
        <SignInSteps origin={origin} />
      </ol>
      {platform === 'configure' && (
        <a href="#profile-limit">Firefox says “Account limit reached for this profile”</a>
      )}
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
              Tap the <strong>three dots (⋮)</strong>, then your account name. Check the time under{' '}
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
  const signIn = platform === 'configure' ? '#signin' : `#${platform}-signin`
  return (
    <>
      <h2 class="af-help">Need a hand?</h2>
      {platform === 'configure' && (
        <details id="profile-limit">
          <summary>Account limit reached for this profile</summary>
          <p>
            Firefox remembers the last account used in this profile, even after sign-out. You don’t
            need to reset your recovery key.
          </p>
          <p>
            <strong>Keep the accounts separate:</strong> Choose{' '}
            <strong>Create a new profile</strong>, then{' '}
            <a href="#configure">set the server address</a> in that profile and sign in there.
          </p>
          <p>
            <strong>Bring your existing data with you:</strong> Only merge if both accounts are
            yours. Bookmarks, passwords and history from this profile can sync to your other
            devices. Changing the setting back won’t undo a merge.
          </p>
          <ol>
            <li>
              Cancel the dialog. In <code>about:config</code>, search for:
              <Value id="merge-pref" text="browser.profiles.sync.allow-danger-merge" />
            </li>
            <li>
              If the preference exists, note its original value and set it to <code>true</code>. If
              it’s missing, use a new profile instead.
            </li>
            <li>Try signing in again. Check the account and confirm the merge.</li>
            <li>
              Return to <code>about:config</code> and restore the original value, even if you
              cancelled.
            </li>
          </ol>
        </details>
      )}
      {platform !== 'configure' && (
        <details>
          <summary>
            I don’t see “{platform === 'ios' ? 'Advanced Sync Settings' : 'Sync Debug'}”
          </summary>
          <p>
            Make sure you’re signed out of Firefox.{' '}
            {platform === 'ios'
              ? 'In Firefox Settings, scroll down to About. Tap the Firefox version number five times. Scroll back up and look below “Sync and Save Data.”'
              : 'Open About Firefox and tap the Firefox logo five times. Go back to Settings and look below “Sign in.” If you restarted Firefox, repeat the five taps.'}{' '}
            <a href={'#' + platform}>Show me where to tap</a>.
          </p>
        </details>
      )}
      <details>
        <summary>Firefox is asking me to sign in to Mozilla</summary>
        <p>
          Go back without entering your email. Check the{' '}
          <a href={'#' + platform}>account address</a>.{' '}
          {platform === 'ios' &&
            'In Advanced Sync Settings, turn on only “Use Custom FxA Content Server.” '}
          {platform === 'android' &&
            'In Sync Debug, the address goes only under Custom Mozilla account server, with no slash at the end. Leave Custom Sync server and Custom Push server empty. Keep “Use New React Mozilla Account page” unchecked. Tap Stop Firefox. '}
          Close Firefox, open it again and <a href={signIn}>sign in from Firefox</a>.
        </p>
      </details>
      <details>
        <summary>Nothing happens when I try to sign in</summary>
        <p>
          Opening the website in a tab won’t connect Firefox. Close Firefox, open it again, then{' '}
          <a href={signIn}>start from Firefox’s sign-in button</a>.
        </p>
      </details>
      <details>
        <summary>I don’t see my bookmarks on my other device</summary>
        <p>
          Check that both devices show the same account. On each device, open Firefox’s Sync
          settings, turn on <strong>Bookmarks</strong> and choose <strong>Sync Now</strong>. If
          Firefox asks you to sign in again, use the same account and recovery key as before.
        </p>
      </details>
      {platform === 'ios' && (
        <details>
          <summary>How do I switch back to Mozilla?</summary>
          <p>
            Sign out in Firefox Settings. Open Advanced Sync Settings again, delete the address you
            pasted and turn off “Use Custom FxA Content Server.” Leave all four switches off. Close
            Firefox and open it again. Your saved data stays in your Space.
          </p>
        </details>
      )}
      <details>
        <summary>I can’t find my recovery key</summary>
        <p>
          Check your password manager and any backup you saved. If you set up a passkey, use it to
          view your key in <a href="/settings/recovery">Passkeys &amp; recovery</a>.
        </p>
        <p>
          Keep any device that still works signed in and back up its data. A new key can’t unlock
          your old data. If you need to start over, <a href="/signin">sign in</a> and choose “Forgot
          your recovery key?”. Reset permanently deletes synced data and disconnects all devices on
          this server.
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
      title: platform === 'android' ? 'Tell Firefox where to sign in' : 'Set the server address',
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
