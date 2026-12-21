<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import DeviceIcon from './DeviceIcon.vue'
import { devices, stepId, type Platform } from './devices'
import SetupHelp from './Help.vue'
import SetupPairing from './Pairing.vue'

const { platform } = defineProps<{ platform: Platform }>()
const origin = useRuntimeConfig().public.origin.replace(/\/+$/, '')
const desktop = platform === 'configure'
const signIn = stepId(platform, 'signin')
const steps = [
  { id: platform, title: 'Set the account server', short: 'Server' },
  { id: signIn, title: 'Sign in from Firefox', short: 'Sign in' },
  { id: stepId(platform, 'check'), title: 'Check your sync', short: 'Check' },
]
const nextLink = '.af-row a:last-child'
// Leave every step readable until hydration, including when scripting is disabled.
const current = ref('')
const stepNav = ref<HTMLElement | null>(null)
const pairing = computed(() => current.value === 'add')

type GuideScroll = { hash: string; y: number; nextTop?: number }
let frame = 0
let restoration: AbortController | undefined

function backToSteps() {
  restoration?.abort()
  cancelAnimationFrame(frame)
  const step = stepNav.value?.querySelector<HTMLElement>('[aria-current="step"]')
  // Return past the sticky desktop steps without waiting for animation frames.
  document
    .getElementById('guide-navigation')
    ?.scrollIntoView({ block: 'start', behavior: 'instant' })
  step?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  step?.focus({ preventScroll: true })
}

function followStep(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return
  const link = event.target instanceof Element && event.target.closest('a')
  if (!link || link.target || !link.hash || link.href.split('#')[0] !== location.href.split('#')[0])
    return
  if (link.hash === location.hash) {
    // Repeated help links don't dispatch hashchange.
    event.preventDefault()
    void selectStep()
    return
  }
  // Save the outgoing entry before native fragment navigation hides its panel.
  const guideScroll: GuideScroll = { hash: location.hash, y: window.scrollY }
  if (link.matches(nextLink)) guideScroll.nextTop = link.getBoundingClientRect().top
  history.replaceState({ ...history.state, guideScroll }, '')
}

function restore(panel: HTMLElement, saved: GuideScroll) {
  const next = panel.querySelector(nextLink)
  if (!next || saved.nextTop === undefined) {
    window.scrollTo(0, saved.y)
    return
  }
  const top = saved.nextTop
  const pending = new Set([...panel.querySelectorAll('img')].filter((image) => !image.complete))
  const controller = new AbortController()
  restoration = controller
  const stop = () => controller.abort()
  const options = { signal: controller.signal }
  // Keep the action beside the address in place if a lazy illustration grows above it.
  const align = () => {
    window.scrollTo(0, window.scrollY + next.getBoundingClientRect().top - top)
    if (!pending.size) stop()
  }
  for (const image of pending) {
    const settled = () => {
      pending.delete(image)
      align()
    }
    image.addEventListener('load', settled, options)
    image.addEventListener('error', settled, options)
  }
  for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart'])
    window.addEventListener(event, stop, options)
  align()
}

async function selectStep(saved?: GuideScroll) {
  restoration?.abort()
  cancelAnimationFrame(frame)
  const id = location.hash.slice(1)
  if (id === 'main' && current.value) return
  const profile = desktop && id === 'profile-limit'
  if (profile) current.value = signIn
  else if (desktop && id === 'add') current.value = 'add'
  else current.value = steps.find((step) => step.id === id)?.id ?? platform
  if (!saved && !profile && id !== current.value) return
  await nextTick()
  const target = document.getElementById(profile ? id : current.value)
  if (!target) return
  if (profile && target instanceof HTMLDetailsElement) {
    target.open = true
    target.querySelector('summary')?.focus({ preventScroll: true })
  } else if (pairing.value) {
    target.querySelector('h2')?.focus({ preventScroll: true })
  } else {
    target.focus({ preventScroll: true })
  }
  // Let the router's fragment scroll and the panel visibility change finish first.
  frame = requestAnimationFrame(() => {
    if (saved) restore(target, saved)
    else if (pairing.value) window.scrollTo(0, 0)
    else {
      // The title, device picker and step links wrap independently. Anchor to
      // their start while keeping keyboard focus on the newly revealed panel.
      const start = profile ? target : document.getElementById('guide-navigation')
      if (!start) return
      const heading = target.querySelector('h2')
      if (
        heading &&
        start.getBoundingClientRect().top >= 0 &&
        heading.getBoundingClientRect().bottom <= innerHeight
      )
        return
      start.scrollIntoView({ block: 'start' })
    }
  })
}
function changeStep() {
  const saved = history.state?.guideScroll
  void selectStep(saved?.hash === location.hash ? saved : undefined)
}
onMounted(() => {
  window.addEventListener('hashchange', changeStep)
  void selectStep()
})
onUnmounted(() => {
  window.removeEventListener('hashchange', changeStep)
  cancelAnimationFrame(frame)
  restoration?.abort()
})
</script>

<template>
  <div class="guide" @click="followStep">
    <header id="guide-navigation">
      <div class="guide-title">
        <h1>Set up Firefox Sync</h1>
        <a href="/setup#add" :aria-current="pairing ? 'location' : undefined">Pair by QR code</a>
      </div>
      <nav class="devices" aria-label="Choose your device">
        <a
          v-for="device in devices"
          :key="device.id"
          :href="device.href"
          :aria-current="!pairing && device.id === platform ? 'page' : undefined"
        >
          <DeviceIcon :device="device.id" />
          <span>{{ device.label }}</span>
        </a>
      </nav>
    </header>
    <nav v-if="!pairing" ref="stepNav" class="steps" aria-label="Setup steps">
      <a
        v-for="(step, i) in steps"
        :key="step.id"
        :href="'#' + step.id"
        :aria-label="`Step ${i + 1} of ${steps.length}: ${step.short}`"
        :aria-current="current === step.id ? 'step' : undefined"
      >
        <span>{{ i + 1 }}</span>
        <span>{{ step.short }}</span>
      </a>
    </nav>
    <div class="instructions" :hidden="pairing">
      <section
        v-for="(step, i) in steps"
        :id="step.id"
        :key="step.id"
        class="af-panel"
        :hidden="!!current && current !== step.id"
        tabindex="-1"
        :aria-labelledby="step.id + '-title'"
      >
        <h2
          :id="step.id + '-title'"
          :aria-label="`Step ${i + 1} of ${steps.length}: ${step.title}`"
        >
          {{ step.title }}
        </h2>
        <template v-if="step.id === platform">
          <div v-if="desktop" class="profile"><slot name="profile" /></div>
          <p class="safety">
            <strong>Signed in to Mozilla?</strong>
            {{
              platform === 'android'
                ? 'Tap ⋮ → your account → Sync now.'
                : 'Choose Sync Now in Firefox.'
            }}
            Wait for sync to finish, then sign out.
            <strong>Leave any option to delete local data unchecked.</strong>
          </p>
          <slot name="address" :origin="origin" />
          <slot :origin="origin" />
          <p class="prepare">
            <strong>Before signing in:</strong> Choose a Bluesky or other Atmosphere account with
            personal Spaces for private Sync storage. Save your <strong>recovery key</strong> in a
            safe place, like a password manager.
          </p>
        </template>
        <template v-else-if="step.id === signIn">
          <p>
            <strong>Start in Firefox.</strong> Signing in on the website alone won’t connect this
            profile.
          </p>
          <p v-if="!desktop" class="af-note">
            <strong>Already syncing on a computer?</strong> You can
            <a href="/setup#add">pair by QR code</a> instead of entering your key here.
          </p>
          <ol>
            <slot name="signin" />
            <li>
              On the AT Fire Sync page, look for the fox beside <strong>Firefox setup</strong> and
              the heading <strong>Connect Firefox to Sync</strong>. Before entering your handle,
              check that the part of the address before <code>/signin</code> is exactly
              <strong>{{ origin }}</strong>.
              <p class="safety">
                <strong>Stop if Mozilla asks for your email or the address is different.</strong>
                Go back and <a :href="'#' + platform">check the account server</a> before signing
                in.
              </p>
            </li>
            <li>
              Enter your Bluesky or other Atmosphere handle. Sign in on your provider’s site and
              approve access to your private Firefox Space.
            </li>
            <li>
              Unlock Sync:
              <ul>
                <li>
                  <strong>First device?</strong> Save the new recovery key in your password manager,
                  confirm you’ve saved it and choose <strong>Connect this profile</strong>. Signing
                  in again can’t recover a lost key.
                </li>
                <li>
                  <strong>Another device?</strong>
                  <p class="safety">
                    <strong>If you see a new recovery key, stop.</strong> Check that the server and
                    Atmosphere account match your first device before replacing anything. Keep your
                    saved key.
                  </p>
                  <p>
                    Choose <strong>Unlock with passkey</strong> and approve the prompt to connect
                    directly. If you enter your saved recovery key instead, choose
                    <strong>Connect this profile</strong>.
                  </p>
                </li>
              </ul>
            </li>
          </ol>
          <a v-if="desktop" href="#profile-limit"
            >Seeing “Account limit reached for this profile”?</a
          >
        </template>
        <template v-else>
          <ol>
            <li><slot name="check" /></li>
            <li>
              Choose <strong>Sync Now</strong>. Wait for the last sync time to update and check for
              any errors.
            </li>
          </ol>
          <p class="af-note">
            <strong>One device is enough.</strong> If Firefox shows a recent sync without errors,
            you’re set up on this device.
          </p>
          <h3>Optional: try a bookmark on a second device</h3>
          <p>
            <a href="/setup#add">Pair a phone or tablet by QR code</a> or follow the
            <a href="/setup">desktop guide</a> on another computer. Use the same account and turn on
            bookmark sync on both devices.
          </p>
          <p>
            Save a new bookmark on one device. Choose <strong>Sync Now</strong> on that device, then
            on the other. Look for the bookmark on the second device to confirm it transferred.
          </p>
        </template>
        <div class="af-row">
          <a v-if="steps[i - 1]" :href="'#' + steps[i - 1]?.id">
            ← Back: {{ steps[i - 1]?.title }}
          </a>
          <a v-if="steps[i + 1]" class="af-action pill primary" :href="'#' + steps[i + 1]?.id"
            >Next: {{ steps[i + 1]?.title }} →</a
          >
          <a v-else class="pill primary" href="/settings">Open dashboard →</a>
        </div>
      </section>
      <SetupHelp :platform="platform" :sign-in="signIn" />
      <button v-if="current" type="button" class="back-to-steps" @click="backToSteps">
        <span aria-hidden="true">↑</span> Back to steps
      </button>
    </div>
    <div v-if="desktop" class="pairing" :hidden="!!current && !pairing">
      <section id="add" class="af-panel" aria-labelledby="add-title">
        <SetupPairing :origin="origin" />
      </section>
    </div>
  </div>
</template>

<style scoped>
.guide {
  overflow-anchor: none;
  overflow-wrap: anywhere;
  width: min(calc(100% - 2rem), 46rem);
  margin: clamp(0.65rem, 2vw, 2rem) auto 3rem;
}
#guide-navigation {
  scroll-margin-top: 0.65rem;
}
.guide-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0 0.5rem;
  margin-bottom: 0.5rem;
}
.guide-title a {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  font-size: 0.9rem;
}
.guide-title [aria-current] {
  color: var(--ink);
  text-decoration-thickness: 2px;
}
h1 {
  font-size: clamp(1.3rem, 5.6vw, 2.8rem);
  text-wrap: balance;
}
/* Help, Pairing and the platform slots share the guide's typography. */
.guide :deep(h2) {
  font-size: clamp(1.4rem, 4vw, 2rem);
  margin-bottom: 1rem;
}
.af-panel:focus-visible {
  outline: none;
}
.af-panel:focus-visible > h2 {
  outline: 3px solid var(--focus);
  outline-offset: 4px;
  border-radius: 0.25rem;
}
.guide :deep(p) {
  margin: 1rem 0;
}
.af-panel .prepare,
.profile,
.guide :deep(.safety) {
  line-height: 1.4;
  font-size: 0.9rem;
}
.af-panel .prepare {
  margin-block: 0.65rem;
  color: var(--muted);
}
.af-panel .profile :slotted(details) {
  margin: 0;
}
.guide :deep(.safety) {
  margin-block: 0.65rem;
  padding: 0.55rem 0.75rem;
  border-inline-start: 3px solid var(--action-primary);
  background: light-dark(#fff3e9, #382937);
}
.guide :deep(.safety strong:last-child) {
  display: block;
  color: var(--error);
}
.af-panel:has(.profile) > h2 {
  margin-bottom: 0.2rem;
}
.profile + .safety {
  margin-top: 0.2rem;
}
.prepare strong {
  color: var(--ink);
}
.af-panel :slotted(.first-address) {
  margin-inline: 0;
}
.guide :deep(a) {
  font-weight: 650;
}
.back-to-steps {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 44px;
  margin: 0.75rem 0 0 auto;
  padding: 0.4rem 0.8rem;
  border: 0;
  border-radius: 2rem;
  background: transparent;
  color: var(--accent);
  font: 650 0.9rem/1.4 var(--sans);
  cursor: pointer;
}
.back-to-steps:is(:hover, :focus-visible) {
  background: var(--soft);
}
.af-panel :deep(summary) {
  position: relative;
  display: block;
  min-height: 44px;
  padding-block: 0.6em;
  padding-inline-start: 1.2em;
  cursor: pointer;
  color: var(--accent);
  font-weight: 650;
}
.af-panel :deep(summary::-webkit-details-marker) {
  display: none;
}
.af-panel :deep(summary::before) {
  content: '';
  position: absolute;
  inset-inline-start: 0.15em;
  top: 1.1em;
  border-block: 0.3em solid transparent;
  border-inline-start: 0.45em solid currentColor;
}
.af-panel :deep(details[open] > summary::before) {
  transform: rotate(90deg);
}
.af-panel :deep(summary:hover) {
  text-decoration: underline;
}
.af-panel :deep(details[open] > summary) {
  color: var(--ink);
  margin-bottom: 0.4rem;
}
.guide :deep(ol),
.guide :deep(ul) {
  padding-inline-start: 1.25rem;
}
.guide :deep(li) {
  margin: 1rem 0;
  padding-inline-start: 0.25rem;
}
.guide :deep(li::marker) {
  color: var(--accent);
  font-weight: 700;
}
.guide :deep(.af-note) {
  font-size: 0.95rem;
  background: var(--paper);
  border-left: 3px solid var(--action-primary);
  padding: 0.8rem 1rem;
  margin-block: 0.85rem;
}
nav {
  display: grid;
}
nav a {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-height: 44px;
  text-align: center;
  text-decoration: none;
  padding: 0.3rem 0.1rem;
  line-height: 1.2;
  font-size: 0.95rem;
  border-radius: 0.75rem;
}
.devices a {
  overflow-wrap: normal;
  word-break: normal;
}
.devices svg {
  flex: none;
}
@media (width < 33rem) {
  .devices svg {
    display: none;
  }
}
.devices a:active,
.devices a:not([aria-current]):focus-visible {
  background: var(--panel);
  color: var(--accent);
}
@media (hover: hover) {
  .devices a:not([aria-current]):hover {
    background: var(--panel);
    text-decoration: underline;
  }
}
.devices {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 1fr);
  gap: 0.15rem;
  padding: 0.2rem;
  background: var(--soft);
  border-radius: 1rem;
}
.devices [aria-current] {
  background: var(--ink);
  color: var(--inverse);
}
.steps {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-block: 0.5rem;
}
.steps a {
  position: relative;
  gap: 0.65rem;
  padding: 0.25rem 0.1rem;
  font-size: 0.88rem;
  line-height: 1.25;
}
nav a:focus-visible {
  outline-offset: -3px;
}
@media (hover: hover) {
  .steps a:hover {
    background: var(--soft);
  }
}
.steps span:first-child {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 50%;
  width: 1.75rem;
  height: 1.75rem;
}
.steps [aria-current] {
  color: var(--ink);
  font-weight: 800;
  background: var(--panel);
}
.steps [aria-current] span:first-child {
  background: var(--action-primary);
  color: var(--action-primary-text);
  border-color: transparent;
}
.steps [aria-current] span:first-child::before {
  content: '';
  position: absolute;
  inset: 0.31rem -0.5rem;
  border: 1.5px solid var(--ink);
  border-radius: 50%;
  transform: rotate(-28deg);
  clip-path: polygon(0 0, 29% 0, 29% 100%, 71% 100%, 71% 0, 100% 0, 100% 100%, 0 100%);
}
@media (prefers-reduced-motion: no-preference) {
  nav a,
  .steps span:first-child,
  .back-to-steps,
  .af-panel :deep(summary),
  .af-panel :deep(summary::before) {
    transition:
      background-color 160ms ease-out,
      color 160ms ease-out,
      border-color 160ms ease-out,
      transform 160ms ease-out;
  }
  nav a:active {
    transform: scale(0.98);
  }
  .devices [aria-current] {
    animation: platform-in 180ms ease-out;
  }
  .steps [aria-current] span:first-child::before {
    animation: orbit 200ms ease-out;
  }
  .af-panel:not([hidden]),
  .af-panel :deep(details[open]::details-content) {
    animation: reveal 160ms ease-out;
  }
}
@keyframes platform-in {
  from {
    transform: scale(0.98);
    opacity: 0.82;
  }
}
@keyframes orbit {
  from {
    transform: rotate(-52deg) scale(0.85);
  }
  70% {
    transform: rotate(-25deg) scale(1.04);
  }
}
@keyframes reveal {
  from {
    opacity: 0.65;
  }
}
.af-panel {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 1.4rem;
  padding: clamp(0.9rem, 3vw, 1.75rem);
  margin-block: 0.5rem 1rem;
}
.af-panel :slotted(details) {
  margin-block-start: 1rem;
}
.af-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.8rem;
  margin-top: 1.5rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--line);
}
.af-row .pill {
  margin-inline-start: auto;
  text-align: center;
}
.af-row a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}
@media (min-width: 54rem) {
  .guide {
    width: min(90%, 54rem);
    margin-block: 1.25rem 5rem;
  }
  .guide-title {
    margin-bottom: 0.85rem;
  }
  .guide-title a,
  .devices a {
    font-size: 1rem;
  }
  .devices {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: 0.35rem;
    gap: 0.35rem;
  }
  .devices a {
    min-height: 3.25rem;
  }
  .steps {
    margin-block: 1rem;
  }
  .af-panel {
    padding: 1.5rem clamp(2rem, 3.5vw, 3rem);
  }
  .af-panel .prepare,
  .guide :deep(.safety) {
    font-size: 0.96rem;
  }
  .af-panel :deep(ol > li) {
    margin-block: 1.25rem;
    padding-inline-start: 0.55rem;
  }
  .af-row {
    margin-top: 2rem;
    padding-top: 1.75rem;
  }
}
@media (min-width: 68rem) {
  .guide {
    width: min(90%, 1160px);
    display: grid;
    grid-template-columns: clamp(14rem, 22vw, 16rem) minmax(0, 1fr);
    gap: clamp(2rem, 3vw, 3rem);
    align-items: start;
  }
  .guide > header,
  .pairing {
    grid-column: 1 / -1;
  }
  .pairing {
    width: min(100%, 50rem);
    justify-self: center;
  }
  .instructions {
    grid-column: 2;
  }
  .steps {
    position: sticky;
    top: 2rem;
    grid-template-columns: 1fr;
    margin: 0;
  }
  .steps a {
    justify-content: flex-start;
    text-align: start;
    padding: 0.9rem;
    gap: 1rem;
    font-size: 0.96rem;
  }
  .steps a:not(:last-child)::after {
    content: '';
    position: absolute;
    pointer-events: none;
    inset-inline-start: 1.775rem;
    top: calc(50% + 1.2rem);
    bottom: calc(1.2rem - 50% - 4px);
    border-inline-start: 1px solid var(--border);
  }
  .af-panel {
    margin-top: 0;
  }
}
@media (max-width: 42rem) {
  .guide {
    margin-top: 0.25rem;
  }
  .guide-title {
    margin-bottom: 0.25rem;
  }
  .guide-title a {
    font-size: 0.82rem;
  }
  .af-panel {
    margin-top: 0.25rem;
    padding: 0.75rem;
    border-radius: 1rem;
  }
  .af-panel :deep(ol),
  .af-panel :deep(li) {
    margin-block: 0.7rem;
  }
  .af-panel :deep(ol) {
    line-height: 1.48;
  }
  .guide :deep(h2) {
    margin-bottom: 0.65rem;
  }
  .devices a {
    font-size: clamp(0.78rem, 3.5vw, 0.92rem);
    text-wrap: balance;
  }
  .steps {
    margin-block: 0.3rem;
  }
  .steps a {
    gap: 0.5rem;
    font-size: clamp(0.8rem, 3.6vw, 0.88rem);
  }
  .steps span:first-child {
    width: 1.45rem;
    height: 1.45rem;
  }
  .steps [aria-current] span:first-child::before {
    inset: 0.25rem -0.4rem;
  }
  .af-row .pill {
    width: 100%;
    padding-inline: 0.85rem;
  }
}
@media (max-width: 24rem) {
  .guide {
    width: calc(100% - 1.25rem);
    margin-top: 0.35rem;
  }
  .steps a {
    flex-wrap: wrap;
  }
}
@media (forced-colors: active) {
  nav [aria-current] {
    text-decoration: underline;
  }
}
</style>
