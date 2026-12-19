<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import SetupImage from './Image.vue'
import SetupHelp from './Help.vue'
import SetupPairing from './Pairing.vue'

const { platform } = defineProps<{ platform: 'configure' | 'ios' | 'android' }>()
const origin = useRuntimeConfig().public.origin.replace(/\/+$/, '')
const desktop = platform === 'configure'
const title = {
  configure: 'Set up Firefox Sync',
  ios: 'Set up Firefox Sync on iOS',
  android: 'Set up Firefox Sync on Android',
}[platform]
const prefix = desktop ? '' : `${platform}-`
const signIn = `${prefix}signin`
const check = `${prefix}check`
const devices = [
  { id: 'configure', label: 'Desktop', href: '/setup' },
  { id: 'ios', label: 'iPhone / iPad', href: '/setup/ios' },
  { id: 'android', label: 'Android', href: '/setup/android' },
  { id: 'add', label: 'Add a device', href: '/setup#add' },
]
const steps = [
  {
    id: platform,
    label: 'Settings',
    title: platform === 'android' ? 'Tell Firefox where to sign in' : 'Set the server address',
  },
  { id: signIn, label: 'Sign in', title: 'Sign in from Firefox' },
  { id: check, label: 'Check Sync', title: 'Try a test bookmark' },
]
// Leave every step readable until hydration, including when scripting is disabled.
const current = ref('')
const pairing = computed(() => current.value === 'add')

async function selectStep() {
  const id = location.hash.slice(1)
  if (id === 'main' && current.value) return
  const profile = desktop && id === 'profile-limit'
  if (profile) current.value = signIn
  else if (desktop && id === 'add') current.value = 'add'
  else current.value = steps.find((step) => step.id === id)?.id ?? platform
  if (!profile && id !== current.value) return
  await nextTick()
  const target = document.getElementById(id)
  if (!target) return
  if (profile && target instanceof HTMLDetailsElement) {
    target.open = true
    target.querySelector('summary')?.focus({ preventScroll: true })
  } else {
    target.focus({ preventScroll: true })
  }
  target.scrollIntoView({ block: 'start' })
}
onMounted(() => {
  window.addEventListener('hashchange', selectStep)
  void selectStep()
})
onUnmounted(() => window.removeEventListener('hashchange', selectStep))
</script>

<template>
  <div class="guide">
    <header id="guide-navigation">
      <h1>{{ title }}</h1>
      <nav class="devices" aria-label="Choose your device">
        <a
          v-for="device in devices"
          :key="device.id"
          :href="device.href"
          :aria-current="device.id === (pairing ? 'add' : platform) ? 'page' : undefined"
          >{{ device.label }}</a
        >
      </nav>
      <nav v-if="!pairing" class="steps" aria-label="Setup steps">
        <a
          v-for="(step, i) in steps"
          :key="step.id"
          :href="'#' + step.id"
          :aria-current="current === step.id ? 'step' : undefined"
          ><span>{{ i + 1 }}</span>{{ step.label }}</a
        >
      </nav>
    </header>
    <div :hidden="pairing">
      <section
        v-for="(step, i) in steps"
        :id="step.id"
        :key="step.id"
        class="af-panel"
        :hidden="!!current && current !== step.id"
        tabindex="-1"
        :aria-labelledby="step.id + '-title'"
      >
        <h2 :id="step.id + '-title'">
          <span class="sr-only">Step {{ i + 1 }} of 3: </span>{{ step.title }}
        </h2>
        <template v-if="step.id === platform">
          <p>
            Change one setting so Firefox opens AT Fire Sync when you sign in. You’ll need a Bluesky
            or other Atmosphere account that supports personal Spaces.
          </p>
          <p class="af-note">
            <strong>Already signed in to Mozilla?</strong>
            {{
              platform === 'android'
                ? 'In Firefox, tap the three dots (⋮), then your account name. Tap Sync now. When it finishes, tap Sign out.'
                : 'Sync now, then sign out in Firefox.'
            }}
            Keep your bookmarks and passwords on this device. Leave any option to delete local data
            unchecked.
          </p>
          <slot :origin="origin" />
        </template>
        <template v-else-if="step.id === signIn">
          <p v-if="!desktop" class="af-note">
            <strong>Already syncing on a computer?</strong> You can
            <a href="/setup#add">pair by QR code</a> instead of entering your key here.
          </p>
          <ol>
            <slot name="signin" />
            <li v-if="!desktop">
              Look for the fox in a helmet and <strong>AT Fire Sync</strong> above “Sign in to
              Firefox.” If Mozilla asks for your email, go back and
              <a :href="'#' + platform">check the account address</a> before signing in.
              <SetupImage file="mobile-connect.webp" :width="532" :height="347" />
            </li>
            <li>
              Check that the page opens at <strong>{{ origin }}</strong>. Sign in with your Bluesky
              or other Atmosphere account and approve access to your private Firefox Space.
            </li>
            <li>
              Unlock Sync:
              <ul>
                <li>
                  <strong>First device?</strong> Save the new recovery key in your password manager,
                  then confirm you’ve saved it.
                </li>
                <li>
                  <strong>Another device?</strong> Use the same Atmosphere account and unlock Sync
                  with your passkey or saved recovery key.
                </li>
              </ul>
            </li>
            <li>Choose <strong>Connect this profile</strong> to finish signing in.</li>
          </ol>
          <a v-if="desktop" href="#profile-limit">Switching from Mozilla Sync?</a>
        </template>
        <template v-else>
          <ol>
            <li><slot name="check" /></li>
            <li>Turn on bookmark sync on both devices. Save a new bookmark on one of them.</li>
            <li>
              Choose <strong>Sync Now</strong> on both devices. When the bookmark appears on the
              other device, you’re all set.
            </li>
          </ol>
          <p class="af-note">
            Only one device so far? <a href="/setup#add">Add a phone or tablet</a> or open the
            <a href="/setup">desktop guide</a> on another computer.
          </p>
        </template>
        <div class="af-row">
          <a v-if="i > 0" :href="i === 1 ? '#' + platform : '#' + signIn">← Back</a>
          <a
            v-if="i < 2"
            class="af-action pill primary"
            :href="i === 0 ? '#' + signIn : '#' + check"
            >{{ i === 0 ? 'Continue to sign-in' : 'Check Sync' }} →</a
          >
          <a v-else class="pill primary" href="/settings">Account &amp; devices →</a>
        </div>
      </section>
      <SetupHelp :platform="platform" :sign-in="signIn" />
    </div>
    <div v-if="desktop" :hidden="!!current && !pairing">
      <section id="add" class="af-panel" tabindex="-1" aria-labelledby="add-title">
        <SetupPairing :origin="origin" />
      </section>
    </div>
  </div>
</template>

<style scoped>
.guide {
  width: min(calc(100% - 2rem), 46rem);
  margin: clamp(1rem, 5vw, 5rem) auto;
}
h1 {
  font-size: clamp(1.9rem, 5vw, 3.35rem);
  margin-bottom: 1.25rem;
  text-wrap: balance;
}
.guide :deep(h2) {
  font-size: clamp(1.4rem, 4vw, 2rem);
  margin-bottom: 1rem;
}
.guide :deep(p) {
  margin: 1rem 0;
}
.guide :deep(a) {
  font-weight: 650;
}
.guide :deep(summary) {
  cursor: pointer;
  color: var(--accent);
  font-weight: 650;
}
.guide :deep(summary:hover) {
  text-decoration: underline;
}
.guide :deep(details[open] summary) {
  margin-bottom: 1rem;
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
  border-left: 3px solid #ff985c;
  padding: 0.8rem 1rem;
  margin-block: 1.35rem;
}
nav {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.35rem;
  margin-bottom: 1.2rem;
}
nav a {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-height: 2.9rem;
  text-align: center;
  text-decoration: none;
  padding: 0.55rem 0.1rem;
  font-size: 0.95rem;
}
nav a:hover {
  text-decoration: underline;
}
.devices {
  grid-template-columns: repeat(4, 1fr);
  padding: 0.3rem;
  background: var(--soft);
  border-radius: 1rem;
}
.devices [aria-current] {
  background: var(--ink);
  color: var(--inverse);
  border-radius: 0.75rem;
}
.steps a {
  border-bottom: 3px solid var(--line);
}
.steps span {
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 50%;
  width: 1.75rem;
  height: 1.75rem;
}
.steps [aria-current] {
  border-color: #ff985c;
  color: var(--ink);
}
.steps [aria-current] span {
  background: #ff985c;
  color: #101733;
}
.af-panel {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 1.4rem;
  padding: clamp(1rem, 4vw, 2.25rem);
  scroll-margin-top: min(13rem, 40vh);
  margin-block: 1rem;
}
.af-panel :deep(details) {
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
@media (max-width: 36rem) {
  .devices {
    grid-template-columns: repeat(2, 1fr);
    margin-bottom: 0.5rem;
  }
  .steps a {
    flex-direction: column;
    font-size: 0.8rem;
  }
  .af-panel {
    scroll-margin-top: min(17rem, 40vh);
  }
  .af-row .pill {
    padding-inline: 0.85rem;
  }
}
@media (forced-colors: active) {
  nav [aria-current] {
    text-decoration: underline;
  }
}
</style>
