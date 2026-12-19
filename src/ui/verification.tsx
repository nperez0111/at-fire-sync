import { asset } from './assets.ts'

export function verification(checksum: string, binding: string) {
  return String(
    <section class="sheet security">
      <link rel="stylesheet" href={asset('dashboard.css')} />
      <a href="/settings">← Account overview</a>
      <h1>Passkeys &amp; recovery</h1>
      <p>
        Add a passkey to unlock Sync without typing your recovery key each time. Your browser saves
        an encrypted copy of the key in your Space. Keep the original as a backup.
      </p>
      <div id="verification" data-account-binding={binding} data-checksum={checksum}></div>
      <script type="module" src="/verify.js"></script>
    </section>,
  )
}
