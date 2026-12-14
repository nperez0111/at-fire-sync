import { Value, type SetupProps } from './controls.tsx'

export function IOSSetup({ origin }: SetupProps) {
  return (
    <ol>
      <li>
        In Firefox, open <strong>Menu → Settings</strong>. Scroll down and tap the{' '}
        <strong>Firefox version</strong> row five times.
      </li>
      <li>
        Scroll back up and open <strong>Advanced Sync Settings</strong>.
      </li>
      <li>
        Turn on <strong>Use Custom FxA Content Server</strong>. Leave the other three switches off.
      </li>
      <li>
        Paste this address into <strong>Custom Account Content Server URI</strong> without a slash
        at the end.
        <Value id="ios-account" text={origin} />
      </li>
      <li>Go back to the main Firefox Settings screen.</li>
    </ol>
  )
}

export function AndroidSetup({ origin }: SetupProps) {
  return (
    <ol>
      <li>
        Open <strong>Menu → Settings → About Firefox</strong>. Tap the Firefox logo repeatedly to
        reveal more settings.
      </li>
      <li>
        Go back to the top of Settings. Open{' '}
        <strong>Sync Debug → Custom Mozilla account server</strong>.
      </li>
      <li>
        Paste this address without a slash at the end and tap <strong>OK</strong>.
        <Value id="android-account" text={origin} />
      </li>
      <li>Leave the Sync and Push server fields empty and the React option off.</li>
      <li>
        Tap <strong>Stop Firefox</strong>, then reopen Firefox.
      </li>
    </ol>
  )
}
