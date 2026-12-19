import { newTab } from './controls.tsx'

export function connectAccount(
  username: string,
  linked: boolean,
  reset: boolean,
  binding: string,
  draftKey?: string,
): string {
  return String(
    <div class="af-setup">
      <p class="af-kicker">AT Fire Sync / Account</p>
      <div
        id="connect-controls"
        data-username={username}
        data-linked={String(linked)}
        data-reset={String(reset)}
        data-account-binding={binding}
        data-draft-key={draftKey}
      ></div>
      <noscript>Turn on JavaScript to connect Firefox.</noscript>
      <p>
        <a href="/setup" {...newTab}>
          Setup guide ↗
        </a>
      </p>
      <script type="module" src="/signin.js"></script>
    </div>,
  )
}
