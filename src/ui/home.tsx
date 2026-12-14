export function Arrow() {
  return <span aria-hidden="true">→</span>
}
const icons = [
  'M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-5z',
  'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  'M3 7h18v13H3zM6 3h12M3 11h18',
  'M14 12a5.5 5.5 0 1 0-5 5l2-2h3v-3h3l4-4V4h-4l-4 4M6 12h.2',
]

function FAQ() {
  return (
    <section class="questions wrap" id="faq">
      <div>
        <div class="eyebrow">FAQ</div>
        <h2>Good to know.</h2>
      </div>
      <div>
        <details>
          <summary>Do I need a Mozilla account?</summary>
          <p>
            No. You sign in with an AT Protocol handle, such as your Bluesky handle. Your personal
            data server (PDS) must support{' '}
            <a href="https://atproto.com/guides/spaces">AT Protocol Spaces</a>. Support is still
            rolling out.
          </p>
        </details>
        <details>
          <summary>Can I use my current Firefox profile?</summary>
          <p>
            We recommend a separate desktop profile to keep your existing Sync data intact. The
            setup guide walks you through it. Switching services doesn’t migrate your Mozilla
            account or its data.
          </p>
        </details>
        <details>
          <summary>What can the servers see?</summary>
          <p>
            Firefox encrypts record contents such as bookmarks before upload. Sync metadata, record
            sizes and timing can still be visible. The account service delivers the sign-in code
            that handles your key, so choose a service you trust.{' '}
            <a href="/privacy">Read about privacy</a>.
          </p>
        </details>
        <details>
          <summary>Where does my data go?</summary>
          <p>
            Your personal data server hosts your Firefox Space. Approve access when you sign in and
            we’ll find or create that Space for you. You can also self-host AT Fire Sync.
          </p>
        </details>
        <details>
          <summary>What happens if I lose my key?</summary>
          <p>
            If you have a passkey, open <a href="/settings">Settings</a> → Passkeys &amp; recovery
            to see your recovery key. If you’ve lost both, keep your connected profile intact and
            back up local data before making changes.
          </p>
        </details>
        <details>
          <summary>Does this work on mobile?</summary>
          <p>
            Use the same AT handle and unlock with a passkey or recovery key. See the{' '}
            <a href="/setup#ios">iPhone and iPad guide</a> or the{' '}
            <a href="/setup#android">Android guide</a>.
          </p>
        </details>
      </div>
    </section>
  )
}

function HowItWorks() {
  const steps = [
    [
      'Point Firefox here',
      'Set the account server in a fresh desktop profile or in Firefox’s hidden mobile settings. No extension needed.',
    ],
    [
      'Sign in once',
      'Enter your AT handle in Firefox and approve access to your Firefox Space. We’ll set it up automatically.',
    ],
    [
      'Unlock Sync',
      'Create a passkey and keep a recovery key as a backup. Either can unlock your next device.',
    ],
  ]
  return (
    <section class="guide wrap" id="how">
      <div class="eyebrow">How it works</div>
      <h2>One handle. Your devices.</h2>
      <div class="steps">
        {steps.map(([h, p], i) => (
          <article>
            <b>0{i + 1}</b>
            <h3>{h}</h3>
            <p>{p}</p>
          </article>
        ))}
      </div>
      <a class="pill primary" href="/setup">
        Open setup guide <Arrow />
      </a>
    </section>
  )
}

export function Home() {
  return (
    <>
      <section class="hero wrap">
        <div class="copy">
          <div class="eyebrow">
            <i></i> Firefox for desktop and mobile
          </div>
          <h1>
            Your Firefox.
            <br />
            <em>Your Space.</em>
          </h1>
          <p>
            Sync bookmarks, tabs and history across your devices with your AT Protocol account.
            Store them in your personal Space.
          </p>
          <div class="actions">
            <a class="pill primary" href="/setup">
              Get started <Arrow />
            </a>
            <a class="under" href="#how">
              How it works
            </a>
          </div>
        </div>
        <img
          class="scene"
          src="/flight.svg"
          width="640"
          height="540"
          fetchpriority="high"
          alt="A paper plane glides over a mountain lake at sunset."
        />
      </section>
      <div class="ribbon wrap">
        {['Bookmarks', 'History', 'Open tabs', 'Passwords'].map((name, i) => (
          <span>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d={icons[i]} />
            </svg>
            {name}
          </span>
        ))}
      </div>
      <HowItWorks />
      <FAQ />
    </>
  )
}
