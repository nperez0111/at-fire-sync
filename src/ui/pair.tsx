export function screen(phone: boolean, username?: string) {
  return String(
    <div class="af-setup">
      <p class="af-kicker">AT Fire Sync / Pairing</p>
      <h1>{phone ? 'Connect this device' : 'Pair a mobile device'}</h1>
      <div
        class="af-panel"
        id="qr-screen"
        data-mode={phone ? 'phone' : 'desktop'}
        data-username={username}
      >
        <div id="qr-controls">
          <noscript>Enable JavaScript to pair your phone.</noscript>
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
    <p>Connect your first Firefox profile and save its recovery key before pairing a phone.</p>
    <a href="/connect">Connect Firefox</a> · <a href="/setup">Setup guide</a>
  </section>,
)
