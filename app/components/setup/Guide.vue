<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import DeviceIcon from './DeviceIcon.vue'
import { devices } from './devices'
import SetupHelp from './Help.vue'
import SetupPairing from './Pairing.vue'

const { platform } = defineProps<{ platform: 'configure' | 'ios' | 'android' }>()
const origin = useRuntimeConfig().public.origin.replace(/\/+$/, '')
const desktop = platform === 'configure'
const prefix = desktop ? '' : `${platform}-`
const signIn = `${prefix}signin`
const check = `${prefix}check`
const steps = [
  { id: platform, title: 'Set the account server', short: 'Server' },
  { id: signIn, title: 'Sign in from Firefox', short: 'Sign in' },
  { id: check, title: 'Check your sync', short: 'Check' },
]
// Leave every step readable until hydration, including when scripting is disabled.
const current = ref('')
const pairing = computed(() => current.value === 'add')

type GuideScroll = { hash: string; y: number; nextTop?: number }
let frame = 0
let restoration: AbortController | undefined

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
  if (link.matches('.af-row a:last-child')) guideScroll.nextTop = link.getBoundingClientRect().top
  history.replaceState({ ...history.state, guideScroll }, '')
}

function restore(panel: HTMLElement, saved: GuideScroll) {
  const next = panel.querySelector('.af-row a:last-child')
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
      start?.scrollIntoView({ block: 'start' })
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
          class="setup-device-tab"
          :href="device.href"
          :aria-current="!pairing && device.id === platform ? 'page' : undefined"
        >
          <DeviceIcon :device="device.id" />
          <span>{{ device.label }}</span>
        </a>
      </nav>
    </header>
    <nav v-if="!pairing" class="steps" aria-label="Setup steps">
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
          <p class="prepare">
            Use <strong>Bluesky</strong> or another Atmosphere account with personal Spaces for
            private Sync storage. Save your <strong>recovery key</strong> somewhere safe, like a
            password manager.
          </p>
          <slot :origin="origin" />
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
              the heading <strong>Connect your account</strong>. Before entering your handle, check
              that the part of the address before <code>/signin</code> is exactly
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
    </div>
    <div v-if="desktop" class="pairing" :hidden="!!current && !pairing">
      <section id="add" class="af-panel" aria-labelledby="add-title">
        <SetupPairing :origin="origin" />
      </section>
    </div>
  </div>
</template>

<style scoped src="./guide.css"></style>

<style scoped>
.guide nav.devices > a.setup-device-tab {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 0.25rem;
  padding-block: 0.45rem;
  overflow-wrap: normal;
  word-break: normal;
}
.guide .setup-device-tab > svg {
  flex: none;
}
@media (min-width: 33rem) {
  .guide nav.devices > a.setup-device-tab {
    flex-direction: row;
    gap: 0.45rem;
    padding-block: 0.3rem;
  }
}
</style>
