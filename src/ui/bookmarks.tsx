import { asset } from './assets.ts'

export function bookmarks(account?: { did: string; binding: string; keyId?: string }) {
  return String(
    <>
      <section
        id="library"
        data-mark={asset('mark.svg')}
        data-did={account?.did}
        data-account-binding={account?.binding}
        data-key-id={account?.keyId}
      ></section>
      <script type="module" src="/bookmarks.js"></script>
    </>,
  )
}
