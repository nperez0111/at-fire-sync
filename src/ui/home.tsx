import { asset } from './assets.ts'

export const repository = 'https://github.com/nperez0111/at-fire-sync'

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
    <section class="questions wrap" id="faq" aria-labelledby="faq-title" tabIndex={-1}>
      <div>
        <div class="eyebrow" id="faq-title">
          FAQ
        </div>
        <h2>Good to know.</h2>
      </div>
      <div>
        <details>
          <summary>Do I need a Mozilla account?</summary>
          <p>
            No. Sign in with your Bluesky or other Atmosphere account. Your personal data server
            (PDS) must support <a href="https://atproto.com/guides/spaces">AT Protocol Spaces</a>.
            Support is still rolling out.
          </p>
        </details>
        <details>
          <summary>Can I use my current Firefox profile?</summary>
          <p>
            Yes. If you use Mozilla Sync, sync now, then sign out and keep your data on this device.
            AT Fire Sync syncs the data in your profile, not records stored only at Mozilla. Use a
            separate profile if you want to keep using both services side by side.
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
            we’ll find or create that Space for you.
          </p>
        </details>
        <details>
          <summary>Can I run my own Sync server?</summary>
          <p>
            Yes. AT Fire Sync is open source under the Mozilla Public License 2.0. You can{' '}
            <a href={repository}>inspect the code on GitHub</a>, contribute a fix or{' '}
            <a href={`${repository}/blob/main/docs/self-hosting.md`}>host it yourself</a>. If you
            switch servers, you can keep your Space and recovery key.
          </p>
        </details>
        <details>
          <summary>What happens if I lose my key?</summary>
          <p>
            If you have a passkey, open <a href="/settings/recovery">Passkeys &amp; recovery</a>
            to see your recovery key. If you’ve lost both, keep your connected profile intact and
            back up local data before making changes.
          </p>
        </details>
        <details>
          <summary>Does this work on mobile?</summary>
          <p>
            Use the same Atmosphere account and unlock with a passkey or recovery key. See the{' '}
            <a href="/setup/ios">iPhone and iPad guide</a> or the{' '}
            <a href="/setup/android">Android guide</a>.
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
      'Change the account server in Firefox on your computer or phone. No extension needed.',
    ],
    [
      'Sign in once',
      'Sign in with your Atmosphere account and approve access to your Firefox Space. We’ll set it up automatically.',
    ],
    [
      'Unlock Sync',
      'Save your recovery key in your password manager. Add a passkey if you’d like faster unlocking.',
    ],
  ]
  return (
    <section class="guide wrap" id="how">
      <div class="eyebrow">How it works</div>
      <h2>One handle. Your devices.</h2>
      <ol class="steps">
        {steps.map(([h, p], i) => (
          <li>
            <b aria-hidden="true">0{i + 1}</b>
            <h3>{h}</h3>
            <p>{p}</p>
          </li>
        ))}
      </ol>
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
          <h1>
            One Firefox.
            <br />
            In <em>your</em> orbit.
          </h1>
          <p>
            Pick up where you left off on any device. Sync your Firefox tabs, bookmarks and
            passwords through your own AT Protocol Space.
          </p>
          <nav class="platforms" aria-label="Setup guides by device">
            {[
              ['configure', 'Desktop', 'M4 17V5h16v12M1 18h22l-2 2H3Z'],
              ['ios', 'iOS', 'M9 1.5h6q3 0 3 3v15q0 3-3 3H9q-3 0-3-3v-15q0-3 3-3M11 19.5h2'],
              ['android', 'Android', 'M2 17a10 10 0 0 1 20 0ZM7 8 4 3m13 5 3-5M7 13h.2M17 13h.2'],
            ].map(([id, name, path]) => (
              <a href={id === 'configure' ? '/setup#configure' : '/setup/' + id}>
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d={path} />
                </svg>
                {name}
              </a>
            ))}
          </nav>
          <a class="pill primary" href="/setup" id="start">
            <strong>Set up Firefox</strong> <Arrow />
          </a>
        </div>
        <img
          class="scene"
          src={asset('flight.svg')}
          width="1000"
          height="454"
          fetchpriority="high"
          alt="A fox in a spacesuit floats above Earth between a laptop and phone showing the same bookmark."
        />
      </section>
      <section class="handover wrap" aria-labelledby="sync-heading">
        <div>
          <div class="eyebrow">What syncs</div>
          <h2 id="sync-heading">Take your tabs with you.</h2>
          <p>
            Start reading on one device and open the same tab on another. Firefox encrypts your data
            before sending it to your personal Space.
          </p>
          <div class="ribbon">
            {['Bookmarks', 'History', 'Open tabs', 'Passwords'].map((name, i) => (
              <span>
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d={icons[i]} />
                </svg>
                {name}
              </span>
            ))}
          </div>
        </div>
        <img
          src={asset('satellite.svg')}
          alt="An illustrated satellite relays a tab between two phones."
          width="1000"
          height="454"
          fetchpriority="low"
        />
      </section>
      <HowItWorks />
      <FAQ />
    </>
  )
}
