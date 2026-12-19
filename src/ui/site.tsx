import { raw } from 'hono/html'
import { Home, Arrow, repository } from './home.tsx'
import { asset } from './assets.ts'
import { preview, type PagePath } from './previews.ts'

export function Brand() {
  return (
    <>
      <img width="44" height="44" alt="" src={asset('mark.svg')} />
      AT Fire Sync
    </>
  )
}
type PageProps = { origin: string; path: PagePath | ''; dashboard: boolean }

function Head({ origin, path, dashboard }: PageProps) {
  const home = path === '/'
  const { label, description, imageAlt, image: file, indexable } = preview(path)
  const image = origin + file
  return (
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width,initial-scale=1" />
      <title>{label}</title>
      <meta name="color-scheme" content="light dark" />
      <link
        rel="preload"
        href={asset('allo-latin.woff2')}
        as="font"
        type="font/woff2"
        crossorigin="anonymous"
      />
      <link rel="stylesheet" href={asset('site.css')} />
      {home ? (
        <link rel="preload" href={asset('flight.svg')} as="image" />
      ) : (
        <link rel="stylesheet" href={asset('setup.css')} />
      )}
      {dashboard && <link rel="stylesheet" href={asset('dashboard.css')} />}
      <link rel="preload" href={asset('mark.svg')} as="image" />
      <script src={asset('theme.js')}></script>
      <meta name="description" content={description} />
      {path && (
        <>
          <link rel="canonical" href={origin + path} />
          <meta property="og:url" content={origin + path} />
        </>
      )}
      {!indexable && <meta name="robots" content="noindex,nofollow" />}
      {path && (
        <>
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content="AT Fire Sync" />
          <meta property="og:title" content={label} />
          <meta property="og:description" content={description} />
          <meta property="og:image" content={image} />
          <meta property="og:image:type" content="image/png" />
          <meta property="og:image:width" content="1200" />
          <meta property="og:image:height" content="630" />
          <meta property="og:image:alt" content={imageAlt} />
          <meta name="twitter:card" content="summary_large_image" />
          <meta name="twitter:title" content={label} />
          <meta name="twitter:description" content={description} />
          <meta name="twitter:image" content={image} />
          <meta name="twitter:image:alt" content={imageAlt} />
        </>
      )}
      <link rel="icon" href={asset('mark.svg')} type="image/svg+xml" />
      <script type="module" src="/appearance.js"></script>
      {dashboard && <script type="module" src="/devices.js"></script>}
    </head>
  )
}

function Header({ path, dashboard }: Pick<PageProps, 'path' | 'dashboard'>) {
  return (
    <header class="mast wrap">
      <a class="brand" href="/" aria-current={path === '/' ? 'page' : undefined}>
        <Brand />
      </a>
      <nav aria-label="Main">
        <a href="/setup" aria-current={path.startsWith('/setup') ? 'page' : undefined}>
          Setup
        </a>
        <a href="/privacy" aria-current={path === '/privacy' ? 'page' : undefined}>
          Privacy
        </a>
        <a href="/settings" aria-current={dashboard ? 'true' : undefined}>
          Account<span aria-hidden="true"> ↗</span>
        </a>
      </nav>
    </header>
  )
}

function Footer() {
  return (
    <footer class="foot wrap">
      <a class="brand" href="/">
        <Brand />
      </a>
      <small>Independent project. Not affiliated with Mozilla.</small>
      <nav aria-label="Footer">
        <a href="/setup">Setup</a>
        <a href="/settings">Account & devices</a>
        <a href="/privacy">Privacy</a>
        <a href="/#faq">FAQ</a>
        <a href={repository} rel="noreferrer">
          GitHub
        </a>
      </nav>
      <div class="theme" id="theme" role="radiogroup" aria-label="Theme"></div>
    </footer>
  )
}
// Callers supply rendered fragments; only this boundary accepts trusted markup.

export function page(
  content: string,
  { origin = '', path = '', dashboard = false }: Partial<PageProps> = {},
) {
  return (
    '<!doctype html>' +
    String(
      <html lang="en">
        <Head origin={origin} path={path} dashboard={dashboard} />
        <body>
          <a class="skip" href="#main">
            Skip to content
          </a>
          <Header path={path} dashboard={dashboard} />
          <main id="main" tabIndex={-1}>
            {raw(content)}
          </main>
          <Footer />
        </body>
      </html>,
    )
  )
}

export function home() {
  return String(<Home />)
}

export function accountIntro(path: '/reset' | '/settings/delete' | '/settings/recovery') {
  const { title, description } = preview(path)
  return String(
    <section class="sheet">
      <h1>{title}</h1>
      <p>{description}</p>
      <a class="pill primary" href="/settings">
        Sign in to manage your account <Arrow />
      </a>
    </section>,
  )
}

export function ErrorDetails({
  step,
  status,
  providerStatus,
  code,
}: {
  step: string
  status: number
  providerStatus?: number
  code?: string
}) {
  return (
    <details class="error-details">
      <summary>Error details</summary>
      <dl>
        <dt>Step</dt>
        <dd>{step}</dd>
        <dt>AT Fire Sync</dt>
        <dd>HTTP {status}</dd>
        {providerStatus !== undefined && (
          <>
            <dt>Provider</dt>
            <dd>HTTP {providerStatus}</dd>
          </>
        )}
        {code && (
          <>
            <dt>OAuth error</dt>
            <dd>
              <code>{code}</code>
            </dd>
          </>
        )}
      </dl>
    </details>
  )
}

export function login(
  target?: '/pair' | '/settings' | '/settings/clients' | '/bookmarks',
  mobile?: string,
  retry?: { handle: string; unresolved: boolean },
) {
  const heading =
    target === '/pair'
      ? 'Pair a mobile device'
      : target === '/bookmarks'
        ? 'Open your Firefox bookmarks'
        : target
          ? 'Account & devices'
          : 'Sign in to Firefox'
  return String(
    <section class="sheet">
      <div class="eyebrow">AT Fire Sync</div>
      <h1>{heading}</h1>
      <p>
        {target === '/pair' || target === '/bookmarks'
          ? 'Sign in with the same Atmosphere account you use for Sync. Then unlock with your passkey or recovery key.'
          : target
            ? 'Sign in with your Bluesky or other Atmosphere account to manage your Firefox devices. You won’t need your Sync recovery key.'
            : 'Sign in with your Bluesky or other Atmosphere account. Your provider will ask you to approve access to your Firefox Space.'}
      </p>
      <link rel="stylesheet" href="/typeahead.css" />
      <script type="module" src="/typeahead.js"></script>
      <form action="/login" method="post">
        {retry && (
          <p role="alert" id="login-error">
            {retry.unresolved
              ? 'We couldn’t verify this handle. Check the spelling and include the full domain, like alice.bsky.social. If it looks right, try again later.'
              : 'We couldn’t reach your sign-in provider. Try again shortly.'}
          </p>
        )}
        {retry && (
          <ErrorDetails
            step={retry.unresolved ? 'Verify handle' : 'Find sign-in provider'}
            status={retry.unresolved ? 400 : 503}
          />
        )}
        <label for="handle">Handle or username</label>
        {mobile !== undefined && <input type="hidden" name="mobile" value={mobile} />}
        {target ? <input type="hidden" name="return" value={target} /> : null}
        {/* Manual login remains usable if the picker bundle cannot load. */}
        <div id="actor-picker">
          <input
            name="handle"
            value={retry?.handle}
            aria-describedby={retry && 'login-error'}
            required
            id="handle"
            autocomplete="username"
            autocapitalize="off"
            spellcheck={false}
            maxLength={254}
            placeholder="alice.bsky.social"
          />
          <button class="pill primary">
            Continue <Arrow />
          </button>
        </div>
      </form>
      <p>You’ll enter your password only on your provider’s site.</p>
      <a href="/setup">View setup instructions</a>
      {target === '/bookmarks' && (
        <p>
          <a href="/bookmarks?demo">Explore a sample library</a>
        </p>
      )}
    </section>,
  )
}

export const privacy = String(
  <section class="sheet">
    <h1>Privacy</h1>
    <h2>Handle suggestions</h2>
    <p>
      As you type in the handle field, your browser sends search text to Bluesky’s public search
      service (public.api.bsky.app) and requests profile pictures from cdn.bsky.app. You can enter a
      full handle even if suggestions are unavailable.
    </p>
    <h2>Identity</h2>
    <p>
      AT Fire Sync uses AT Protocol OAuth to sign you in and request access to your Firefox Space.
      It stores authorization state, provider tokens, your identity, Firefox sessions, device
      details, a signing secret and a key fingerprint. A secure cookie keeps you signed in across
      browser restarts. On a shared computer, sign out from <a href="/settings">Account</a> when
      you’re done.
    </p>
    <h2>Storage</h2>
    <p>
      Sync temporarily stores batches locally and writes snapshots to your personal AT Space.
      Firefox encrypts sensitive records before sync. Some metadata is unencrypted, including
      collection names and modification times. Your PDS controls access to the Space.
    </p>
    <h2>Diagnostics</h2>
    <p>
      The dashboard stores the last activity time per device, collection counts, payload sizes,
      timestamps and a short error category locally on the server. Service logs record request
      categories, status codes, latency and transfer sizes without record contents or account IDs.
    </p>
    <h2>Your key</h2>
    <p>
      The sign-in page generates your recovery key locally and passes it encrypted to Firefox. Trust
      the server as you would any provider of software handling secrets. Save the key privately and
      never share it. Until setup finishes, the same signed-in browser can reuse an encrypted draft
      for up to a year. After sign-in, an encrypted local copy is available for pairing and recovery
      for 15 minutes or until you sign out, whichever comes first.
    </p>
    <p>
      For each passkey, your browser encrypts a copy of the recovery key. Your personal Space stores
      that copy with the passkey name, credential ID and encryption parameters. Your passkey secret
      stays on your device or with your passkey provider. Removing the backup doesn’t delete the
      passkey.
    </p>
    <h2>Bookmark privacy</h2>
    <p>
      The bookmark manager decrypts and searches your library in this tab. It locks after 15
      minutes. Locking does not clear your clipboard or browser history. When you choose a sharing
      destination, that service receives the URL you reviewed, even if you cancel there.
    </p>
    <h2>Disconnecting</h2>
    <p>
      Send Tab commands stay in the receiving device’s queue for up to 28 days or 256 messages.
      Disconnecting the recipient clears its queue. Disconnecting a sender doesn’t recall messages.
    </p>
    <p>
      Sign out in Firefox and revoke AT Fire Sync at your AT provider. This stops future access once
      tokens expire; it does not erase existing snapshots, local profiles or service databases.
    </p>
    <h2>Deleting your account</h2>
    <p>
      In <a href="/settings">Account &amp; devices</a>, choose “Delete AT Fire Sync account”. Sign
      in again and type DELETE to remove your settings, device sessions, access grants and Sync
      diagnostics from this server. A hashed identifier is kept for 20 minutes to block old sign-in
      attempts.
    </p>
    <p>
      You can also erase Firefox Sync snapshots and passkey backups from your personal Space.
      They’re kept by default. Your Atmosphere account and local Firefox data aren’t deleted.
      Contact your server operator about backups or if you can’t sign in.
    </p>
    <p>No third-party analytics or remote fonts are used.</p>
  </section>,
)
