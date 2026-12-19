<script setup lang="ts">
import PublicFAQ from '~/components/public/FAQ.vue'
const devices = [
  { link: '/setup', name: 'Desktop', icon: 'M4 17V5h16v12M1 18h22l-2 2H3Z' },
  {
    link: '/setup/ios',
    name: 'iOS',
    icon: 'M9 1.5h6q3 0 3 3v15q0 3-3 3H9q-3 0-3-3v-15q0-3 3-3M11 19.5h2',
  },
  {
    link: '/setup/android',
    name: 'Android',
    icon: 'M2 17a10 10 0 0 1 20 0ZM7 8 4 3m13 5 3-5M7 13h.2M17 13h.2',
  },
]
const collections = {
  Bookmarks: 'M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-5z',
  History: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  'Open tabs': 'M3 7h18v13H3zM6 3h12M3 11h18',
  Passwords: 'M14 12a5.5 5.5 0 1 0-5 5l2-2h3v-3h3l4-4V4h-4l-4 4M6 12h.2',
}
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
</script>

<template>
  <div>
    <section class="hero wrap">
      <div class="copy">
        <h1>
          One Firefox.
          <br />
          In <em>your</em> orbit.
        </h1>
        <p>
          Pick up where you left off on any device. Sync your Firefox tabs, bookmarks and passwords
          through your own AT Protocol Space.
        </p>
        <nav class="platforms" aria-label="Setup guides by device">
          <a v-for="device in devices" :key="device.link" :href="device.link">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path :d="device.icon" /></svg
            >{{ device.name }}
          </a>
        </nav>
        <a class="pill primary" href="/setup" id="start">
          <strong>Set up Firefox</strong> <span aria-hidden="true">→</span>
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
      <a class="pill primary" href="/setup"> Open setup guide <span aria-hidden="true">→</span> </a>
    </section>
    <PublicFAQ />
  </div>
</template>

<style scoped>
.hero {
  text-align: center;
  padding-top: clamp(35px, 6vh, 80px);
  overflow: hidden;
}
.scene {
  width: min(100%, 840px);
  height: auto;
  display: block;
  margin: auto;
}
.platforms {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 24px;
  margin: 22px 0 18px;
}
.platforms a {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 44px;
  color: inherit;
  text-decoration: none;
}
.platforms a:hover {
  text-decoration: underline;
}
.platforms svg {
  width: 23px;
  height: 23px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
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
  margin: 22px auto;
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
  border-bottom: 3px solid #ff985c;
}
.steps h3 {
  margin: 22px 0 14px;
  font-size: 27px;
}
@media (max-width: 740px) {
  .scene {
    width: 112%;
    max-width: 620px;
    margin: 24px 0 0;
    position: relative;
    left: 50%;
    transform: translateX(-50%);
  }
  .platforms {
    font-size: 15px;
    gap: 16px;
  }
  .platforms a {
    gap: 4px;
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
@media (max-width: 480px) {
  .hero h1 {
    font-size: min(11vw, 44px);
  }
  .platforms {
    gap: 13px;
    font-size: 14px;
  }
}
</style>
