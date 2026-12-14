import { GuideImage, Value, type SetupProps } from './controls.tsx'

export function IOSSetup({ origin }: SetupProps) {
  return (
    <ol>
      <li>
        On your iPhone or iPad, tap <strong>Copy</strong>. You’ll paste this address into Firefox in
        a moment.
        <Value id="ios-account" text={origin} />
      </li>
      <li>
        In Firefox, open <strong>Menu → Settings</strong>. Scroll down to <strong>About</strong>.
        Tap the row with the Firefox version number <strong>five times</strong>. Your numbers may
        look different.
        <GuideImage file="ios-version.svg" width={360} height={164} />
      </li>
      <li>
        Scroll back up and tap <strong>Advanced Sync Settings</strong>, just below{' '}
        <strong>Sync and Save Data</strong>.
        <GuideImage file="ios-account.svg" width={360} height={132} />
      </li>
      <li>
        Turn on <strong>Use Custom FxA Content Server</strong>. Leave the other three switches off.
        <GuideImage file="ios-servers.svg" width={360} height={286} />
      </li>
      <li>
        Touch and hold the box under <strong>Custom Account Content Server URI</strong>, then tap{' '}
        <strong>Paste</strong>.
      </li>
      <li>Go back to the main Firefox Settings screen.</li>
    </ol>
  )
}

export function AndroidSetup({ origin }: SetupProps) {
  return (
    <ol>
      <li>
        On your Android phone or tablet, tap <strong>Copy</strong> below. You’ll paste this address
        into Firefox’s settings in a moment.
        <Value id="android-account" text={origin} />
      </li>
      <li>
        In Firefox, tap the <strong>three dots (⋮)</strong>, then <strong>Settings</strong>. Scroll
        down to the bottom and tap <strong>About Firefox</strong>.
        <GuideImage file="android-about.webp" width={532} height={235} />
      </li>
      <li>
        Tap the big Firefox logo <strong>five times</strong>. Look for a short message that says
        “Debug menu enabled.” This reveals a hidden setting.
        <GuideImage file="android-logo.webp" width={532} height={278} />
      </li>
      <li>
        Go back one screen to <strong>Settings</strong>. Scroll to the top and tap{' '}
        <strong>Sync Debug</strong> just below Sign in.
        <GuideImage file="android-debug.webp" width={532} height={344} />
      </li>
      <li>
        Tap <strong>Custom Mozilla account server</strong>. Even though it says “Mozilla,” this is
        where you tell Firefox to use AT Fire Sync. Leave the other two addresses empty.
        <GuideImage file="android-account.webp" width={532} height={321} />
      </li>
      <li>
        Clear any text in the box. Touch and hold inside the box, tap <strong>Paste</strong>, then
        tap <strong>OK</strong>. Check that the address now appears under{' '}
        <strong>Custom Mozilla account server</strong>.
      </li>
      <li>
        Tap <strong>Stop Firefox</strong>, which now appears below Custom Push server. Firefox will
        close. That’s expected. Tap the Firefox icon on your phone or tablet to open it again. The
        new setting now takes effect.
        <GuideImage file="android-stop.webp" width={532} height={302} />
      </li>
    </ol>
  )
}
