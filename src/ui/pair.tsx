export function screen(phone: boolean, username?: string, binding?: string) {
  return String(
    <div class="af-setup">
      <p class="af-kicker">AT Fire Sync / Pairing</p>
      <h1>{phone ? 'Connect this device' : 'Pair a phone or tablet'}</h1>
      <div
        class="af-panel"
        id="qr-screen"
        data-mode={phone ? 'phone' : 'desktop'}
        data-username={username}
        data-account-binding={binding}
      >
        <div id="qr-controls">
          <noscript>Turn on JavaScript to pair your devices.</noscript>
        </div>
        <p>
          <a href={phone ? '/setup' : '/pair'}>{phone ? 'Setup guide' : 'Start over'}</a>
        </p>
      </div>
      <script type="module" src="/signin.js"></script>
    </div>,
  )
}

export const setupFirst = String(
  <section class="sheet">
    <h1>Set up Sync first</h1>
    <p>
      On your computer, connect Firefox and save your recovery key. Then come back here to pair.
    </p>
    <a href="/connect">Connect Firefox</a> · <a href="/setup">Setup guide</a>
  </section>,
)
