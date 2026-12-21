<script setup lang="ts">
import PublicFAQ from '~/components/public/FAQ.vue'
import DeviceIcon from '~/components/setup/DeviceIcon.vue'
import { devices } from '~/components/setup/devices'

// Prioritize the hero font and artwork only on the homepage.
useHead({
  link: [
    {
      rel: 'preload',
      href: '/allo-latin.woff2',
      as: 'font',
      type: 'font/woff2',
      crossorigin: 'anonymous',
    },
    { rel: 'preload', href: '/flight.svg', as: 'image' },
  ],
})

// The public page middleware shares this lookup with SiteHeader. Wait for it
// here too, since the header and page can render concurrently.
const signedIn = useState('navigation-session', () => false)
const session = useRequestEvent()?.context.navigationSession as (() => Promise<boolean>) | undefined
if (session) {
  onServerPrefetch(async () => {
    signedIn.value = await session().catch(() => false)
  })
}

const collections = {
  Bookmarks: 'M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-5z',
  History: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  'Open tabs': 'M3 7h18v13H3zM6 3h12M3 11h18',
  Passwords: 'M14 12a5.5 5.5 0 1 0-5 5l2-2h3v-3h3l4-4V4h-4l-4 4M6 12h.2',
}
const steps = [
  [
    'Set up Firefox',
    'Choose your device and change the account server in Firefox settings. No extension needed.',
  ],
  [
    'Connect Firefox to Sync',
    'Sign in from Firefox with your Atmosphere account. Back up your recovery key before connecting. Signing in again can’t recover a lost key.',
  ],
  [
    'Check your sync',
    'Check the last sync time in Firefox. One device is enough to get started. With two, try syncing a bookmark.',
  ],
]
</script>

<template>
  <div>
    <p id="browser-cleanup" class="wrap" role="alert" tabindex="-1">
      Removal of the saved key and encrypted snapshots couldn’t be confirmed during sign-out. Clear
      site data for this website to remove them from this browser.
    </p>
    <section class="hero wrap">
      <div class="copy">
        <h1>
          One Firefox.
          <br />
          In <em>your</em> orbit.
        </h1>
        <p>
          Pick up where you left off. Sync Firefox tabs, bookmarks and passwords across your
          devices.
        </p>
        <a v-if="signedIn" class="pill primary" href="/settings">
          Open dashboard <span aria-hidden="true">→</span>
        </a>
      </div>
      <img
        class="scene"
        src="/flight.svg"
        width="1000"
        height="454"
        fetchpriority="high"
        alt="A fox in a spacesuit floats above Earth between a laptop and phone showing the same bookmark."
      />
      <div class="choices">
        <h2 id="start" tabindex="-1">
          {{ signedIn ? 'Connect a Firefox device' : 'Choose your Firefox setup guide' }}
        </h2>
        <p v-if="signedIn" class="prepare">
          You’re logged in to the dashboard. Connect each Firefox device separately using the same
          handle and server.
        </p>
        <p v-else class="prepare">
          Connect Firefox with a Bluesky or other Atmosphere account that supports
          <a href="#faq">personal Spaces</a>.
        </p>
        <nav class="platforms" :class="{ featured: !signedIn }" aria-labelledby="start">
          <a v-for="device in devices" :key="device.id" :href="device.href">
            <DeviceIcon :device="device.id" />
            <span>{{ device.label }}</span>
            <span class="arrow" aria-hidden="true">→</span>
          </a>
        </nav>
        <a v-if="!signedIn" class="dashboard" href="/signin">Log in to your dashboard</a>
        <div class="pair">
          <span>Syncing on a computer?</span>
          <a href="/setup#add">Pair a phone or tablet by QR code</a>
        </div>
      </div>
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
          <span v-for="(icon, name) in collections" :key="name">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path :d="icon" /></svg>{{ name }}
          </span>
        </div>
      </div>
      <img
        src="/satellite.svg"
        alt="An illustrated satellite relays a tab between two phones."
        width="1000"
        height="454"
        fetchpriority="low"
      />
    </section>
    <section class="guide wrap" id="how">
      <div class="eyebrow">How it works</div>
      <h2>One handle. Your devices.</h2>
      <ol class="steps">
        <li v-for="([title, description], i) in steps" :key="title">
          <b aria-hidden="true">0{{ i + 1 }}</b>
          <h3>{{ title }}</h3>
          <p>{{ description }}</p>
        </li>
      </ol>
      <a class="pill primary" href="#start">Choose your device <span aria-hidden="true">↑</span></a>
    </section>
    <PublicFAQ />
  </div>
</template>

<style scoped>
#browser-cleanup:not(:target) {
  display: none;
}
#browser-cleanup:target {
  padding: 1rem;
  background: var(--soft);
  border-left: 4px solid var(--error);
  scroll-margin-top: 5rem;
}
.hero {
  display: grid;
  grid-template-columns: 2fr 3fr;
  align-items: center;
  gap: clamp(1.5rem, 4vw, 3rem) 2%;
  padding-block: clamp(1.5rem, 5vh, 4rem);
}
.choices {
  grid-column: 1 / -1;
  text-align: center;
  min-width: 0;
}
.scene {
  width: 100%;
  height: auto;
  display: block;
  margin: auto;
}
#start {
  font-size: clamp(1.2rem, 2.4vw, 1.55rem);
  letter-spacing: -0.02em;
  scroll-margin-top: 2rem;
}
.platforms {
  display: grid;
  grid-template-columns: 1fr 1.25fr 1fr;
  max-width: 35rem;
  margin: 1rem auto 0.4rem;
  gap: clamp(0.4rem, 1vw, 0.8rem);
}
.platforms a {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 54px;
  background: var(--soft);
  border: 1px solid var(--line);
  border-radius: 0.8rem;
  color: var(--ink);
  font: 650 0.96rem/1.35 var(--sans);
  text-decoration: none;
  position: relative;
}
.platforms.featured a {
  background: var(--action-primary);
  color: var(--action-primary-text);
  border-color: transparent;
}
.arrow {
  font-size: 1.25em;
  line-height: 1;
}
.platforms a:focus-visible {
  outline-offset: 2px;
}
@media (hover: hover) {
  .platforms a:hover {
    border-color: currentColor;
    background: var(--panel);
  }
  .platforms.featured a:hover {
    background: var(--action-primary-hover);
  }
}
.platforms a:active {
  box-shadow: inset 0 0 0 2px currentColor;
}
.pair {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0 0.4rem;
  color: var(--muted);
  font-size: 0.94rem;
}
.dashboard,
.pair a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 0.94rem;
  font-weight: 650;
}
@media (prefers-reduced-motion: no-preference) {
  .platforms svg {
    transition: transform 150ms var(--motion-ease);
  }
  .platforms a:focus-visible svg {
    transform: translateY(-2px);
  }
}
@media (prefers-reduced-motion: no-preference) and (hover: hover) {
  .platforms a:hover svg {
    transform: translateY(-2px);
  }
}
.hero h1 {
  font-size: clamp(44px, 5.1vw, 76px);
  letter-spacing: -0.055em;
  line-height: 1.04;
  font-weight: 580;
}
.hero em {
  font-style: normal;
  color: var(--focus);
}
p {
  color: var(--muted);
}
.copy p {
  font-size: clamp(18px, 1.8vw, 23px);
  line-height: 1.48;
  max-width: 600px;
  margin: 1rem auto 0;
  text-wrap: pretty;
}
.copy .primary {
  margin-top: 1rem;
}
.prepare {
  font-size: 0.94rem;
  margin-top: 0.5rem;
  text-wrap: balance;
}
.handover {
  display: grid;
  grid-template-columns: 2fr 3fr;
  align-items: center;
  gap: 4%;
  padding-block: clamp(48px, 6vw, 88px);
  border-block: 1px solid var(--line);
}
.handover h2 {
  margin: 16px 0 20px;
  font-size: clamp(36px, 4vw, 54px);
  text-wrap: balance;
}
.handover img {
  display: block;
  width: 100%;
  height: auto;
}
.ribbon {
  display: grid;
  grid-template-columns: repeat(2, max-content);
  gap: 16px clamp(16px, 3vw, 42px);
  margin-top: 28px;
  font: 650 17px/1.3 var(--sans);
  letter-spacing: -0.03em;
}
.ribbon span {
  display: flex;
  align-items: center;
  gap: 9px;
}
.ribbon svg {
  width: 22px;
  height: 22px;
  stroke: var(--accent);
  stroke-width: 1.7;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.guide {
  padding-block: clamp(60px, 8vw, 100px);
}
.guide h2 {
  margin: 16px 0 42px;
  font-size: clamp(38px, 4vw, 59px);
}
.steps {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 5%;
  margin: 0 0 42px;
  padding: 0;
  list-style: none;
}
.steps b {
  display: inline-block;
  font: 700 18px var(--sans);
  color: var(--accent);
  border-bottom: 3px solid var(--action-primary);
}
.steps h3 {
  margin: 22px 0 14px;
  font-size: 27px;
}
@media (max-width: 740px) {
  .hero {
    grid-template-columns: minmax(0, 1fr);
    text-align: center;
    gap: 1rem;
  }
  .scene {
    max-width: 24rem;
  }
  .handover {
    grid-template-columns: 1fr;
    gap: 28px;
  }
  .ribbon {
    font-size: 15px;
    column-gap: 6vw;
  }
  .steps {
    display: block;
  }
  .steps li + li {
    margin-top: 30px;
  }
  .steps h3 {
    margin-top: 14px;
  }
}
@media (max-width: 580px) {
  .hero {
    padding-top: 1.5rem;
  }
  .pair {
    display: grid;
    margin-top: 0.3rem;
  }
  .platforms {
    grid-template-columns: 1fr 1.3fr 1fr;
  }
  .platforms a {
    flex-direction: column;
    padding: 8px 2px;
    gap: 5px;
    font-size: clamp(0.8rem, 3.6vw, 1rem);
    text-align: center;
  }
  .arrow {
    position: absolute;
    inset: 0.55rem 0.45rem auto auto;
  }
  .hero h1 {
    font-size: min(11vw, 44px);
  }
}
</style>
