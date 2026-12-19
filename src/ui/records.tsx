export function records(source: { did: string; keyId: string; binding: string }) {
  return String(
    <section class="sheet explorer">
      <a href="/settings">← Account overview</a>
      <h1>Browse Sync records</h1>
      <p>
        Reading through AT Fire Sync for <bdi>{source.did}</bdi>.
      </p>
      <p>
        Decryption happens in this tab. Records can include passwords, payment details and Sync
        encryption keys.
      </p>
      <div
        id="records"
        data-account-binding={source.binding}
        data-did={source.did}
        data-key-id={source.keyId}
      ></div>
      <script type="module" src="/records.js"></script>
    </section>,
  )
}
