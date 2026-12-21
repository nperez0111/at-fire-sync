<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import KeyFile from '../keys/KeyFile.vue'
import { android, ios } from '../setup/devices'
import { pairingPolling } from '../../../src/client/pair-polling.js'
import { post } from '../../../src/client/form.js'
import { derive, encrypt } from '../../../src/client/keys.js'
import { firefox, deliver } from '../../../src/client/webchannel.js'
import { supported, unlock } from '../../../src/client/passkey.js'
import { recalled, remember } from '../../../src/client/session.js'
import { comparisonNumber, drawQR, type Mobile } from './qr'
import { takePairing } from './fragment'

const props = defineProps<{
  phone?: boolean
  username?: string
  binding?: string
  origin?: string
}>()
const recovery = ref<HTMLInputElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const polling = pairingPolling(props.phone)
const seconds = ref(0)
const busy = ref(false)
const backup = shallowRef<Parameters<typeof unlock>[0] | false | null>(null)
const error = ref('')
type Screen = {
  initial?: boolean
  title?: string
  message?: string
  qr?: boolean
  waiting?: boolean
  synced?: boolean
  number?: string
  label?: string
}
const screen = shallowRef<Screen>({
  initial: true,
  title: props.phone ? undefined : 'On your computer',
  message: props.phone
    ? 'Continue only if you scanned the QR code on your own computer.'
    : 'Unlock Sync on this computer to see your QR code.',
  label: props.phone ? 'Continue' : undefined,
})
const preparing = computed(() => !props.phone && screen.value.initial && backup.value === null)

// Keep approval callbacks out of reactive and SSR state.
let confirm: (() => Promise<void>) | undefined
const expired = 'Pairing expired. Start over for a new code.'
const restart = props.phone
  ? 'Start over on your computer, then scan the new code with Firefox on this device.'
  : 'Start over on this computer for a new QR code.'

function clear() {
  polling.stop()
  if (props.phone) takePairing()
  confirm = undefined
  backup.value = null
  if (canvas.value) canvas.value.width = 0
  if (recovery.value) recovery.value.value = ''
}

function finish(message: string) {
  clear()
  screen.value = { message }
}

function leave() {
  finish(restart)
}

onMounted(() => {
  addEventListener('pagehide', leave)
  if (!props.phone) void start()
})

onBeforeUnmount(() => {
  removeEventListener('pagehide', leave)
  clear()
})

async function start() {
  const cached = await recalled()
  if (!polling.active) return
  if (cached) {
    await run(false, cached)
    if (!polling.active || !screen.value.initial) return
  }
  try {
    const [available, account] = await Promise.all([supported(), post('/passkey/load', {})])
    if (polling.active) backup.value = available && account.entries.length ? account : false
  } catch {
    if (polling.active) backup.value = false
  }
}

function compare(number: string) {
  screen.value = {
    number,
    title: 'Compare the numbers',
    message: props.phone
      ? 'Approve on your computer only if both screens show this number. If they differ, cancel pairing.'
      : 'Approve only if your phone or tablet shows this exact number. If they differ, cancel pairing.',
    label: props.phone ? undefined : 'Numbers match — approve',
  }
}

async function scan() {
  const { id, key } = takePairing() ?? {}
  if (!id || !key) throw Error('Firefox couldn’t find a pairing code.')
  const { ticket, name, account, mobile } = await post('/pair/join', {
    id,
    key,
    query: location.search,
  })
  if (!polling.active) return
  const number = await comparisonNumber(key, mobile)
  if (!polling.active) return
  compare(number)
  const result = await polling.poll('/pair/receive', { id, ticket }, 'code', undefined)
  if (!polling.active) return
  screen.value = {
    number,
    title: 'Approved!',
    message: `Finish signing in to ${name} on this device only if the numbers matched on your own devices.`,
    label: 'Finish signing in',
  }
  confirm = async () => {
    screen.value = { waiting: true, message: 'Finishing sign-in on this device…' }
    const reply = (await firefox('can_link_account', account, mobile.platform)) as
      | { ok?: boolean }
      | undefined
    if (!polling.active) return
    if (!reply?.ok) throw Error('Firefox cancelled sign-in.')
    await deliver(
      account,
      result.sessionToken,
      result.code,
      mobile.state,
      mobile.platform,
      'pairing',
    )
    await waitForSync(result.receipt)
  }
}

async function show(usePasskey: boolean, cached?: string) {
  const value =
    cached ??
    (usePasskey && backup.value ? await unlock(backup.value) : recovery.value?.value.trim())
  if (!polling.active) return
  const match = /^(\d{13})-([\w-]{86})$/.exec(value ?? '')
  if (!match) throw Error('Paste your full saved recovery key.')
  const { proof, kid, k } = await derive(match)
  if (!polling.active) return
  const channel = await post('/pair/start', { proof, kid, cached: !!cached })
  if (!polling.active) return
  const { id } = channel
  if (!cached) await remember(value, channel.wrappingKey)
  if (!polling.active) return
  if (recovery.value) recovery.value.value = ''
  let key: string | undefined
  let previous: string | undefined
  function update(status: { remaining: number; key?: string; mobile?: Mobile }) {
    polling.resetCountdown(
      { remaining: status.remaining, mobile: status.mobile },
      (left: number) => {
        seconds.value = left
      },
      () => finish(expired),
    )
    if (!status.key || !polling.active || !canvas.value) return
    previous = key
    key = status.key
    drawQR(canvas.value, id, key)
    screen.value = {
      qr: true,
      title: 'On your phone or tablet',
      message:
        'Open the QR scanner on the Firefox sign-in screen (Ready to Scan on iOS) and scan this code.',
    }
  }
  update(channel)
  const result = await polling.poll('/pair/status', { id }, 'mobile', update)
  if (!polling.active) return
  const mobile: Mobile = result.mobile
  const used = result.usedPrevious ? previous : key
  if (!used) throw Error(expired)
  const number = await comparisonNumber(used, mobile)
  if (!polling.active) return
  if (canvas.value) canvas.value.width = 0
  compare(number)
  confirm = async () => {
    screen.value = { waiting: true, message: 'Approving this device…' }
    const jwe = await encrypt(mobile, kid, k)
    if (!polling.active) return
    const { receipt } = await post('/pair/approve', { id, challenge: mobile.code_challenge, jwe })
    await waitForSync(receipt)
  }
}

async function waitForSync(receipt: string) {
  if (!polling.active) return
  screen.value = {
    waiting: true,
    title: props.phone ? 'Waiting for Sync' : 'Approved!',
    message: props.phone
      ? 'Keep Firefox open on this device while we check for Sync activity.'
      : 'Finish signing in on your phone. Leave this page open while we check for Sync activity.',
  }
  const synced = await polling.waitForSync(receipt)
  if (!polling.active) return
  if (synced) {
    clear()
    screen.value = { synced: true }
  } else {
    finish(
      `We couldn’t confirm that Sync started. ${props.phone ? 'On this device' : 'On your phone or tablet'}, open Firefox Settings → Sync and tap Sync Now.`,
    )
  }
}

async function run(usePasskey = false, cached?: string) {
  if (busy.value || !polling.active) return
  busy.value = true
  error.value = ''
  try {
    if (confirm) await confirm()
    else if (props.phone) await scan()
    else await show(usePasskey, cached)
  } catch (e) {
    if (!polling.active) return
    if (props.phone || !screen.value.initial) finish(restart)
    error.value = e instanceof Error ? e.message : 'Pairing failed.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="af-setup">
    <h1 v-if="!screen.synced">{{ phone ? 'Connect this device' : 'Pair a phone or tablet' }}</h1>
    <div
      class="af-panel"
      id="qr-screen"
      :class="{ synced: screen.synced }"
      :data-account-binding="binding"
    >
      <div id="qr-controls">
        <section v-if="screen.synced" class="pair-success" role="status">
          <img src="/flight.svg" alt="" width="1000" height="454" />
          <h1>You’re in orbit!</h1>
          <p class="confirmed">
            <span aria-hidden="true">✓</span> Your new device has started syncing.
          </p>
          <p>
            Want to check? Save a bookmark on your computer, then look for it in Firefox on your
            phone.
          </p>
          <p v-if="phone">You can close this tab.</p>
          <a v-else class="af-action" href="/settings#devices">View your devices →</a>
        </section>
        <template v-else>
          <p v-if="!phone && (screen.initial || screen.qr)" class="pair-prerequisite">
            <a href="/setup#add" target="_blank" rel="noopener noreferrer">
              Set up your phone first <span aria-hidden="true">↗</span>
              <span class="sr-only">(opens in a new tab)</span>
            </a>
            <br />
            In Firefox on your phone, set the custom account server to
            <code>{{ origin }}</code>
          </p>
          <div id="qr-step" aria-live="polite" aria-atomic="true">
            <div :key="screen.title" :class="{ waiting: preparing || screen.waiting }">
              <h2 v-if="screen.title">{{ screen.title }}</h2>
              <p :class="{ safety: screen.number || (phone && screen.initial) }">
                <svg
                  v-if="preparing || screen.waiting"
                  width="20"
                  height="20"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  aria-hidden="true"
                >
                  <circle cx="10" cy="10" r="8" />
                  <path d="M10 5v5l3 2" stroke-linecap="round" />
                </svg>
                {{ preparing ? 'Preparing your QR code…' : screen.message }}
              </p>
              <strong v-if="screen.qr" class="safety">Keep this code private.</strong>
              <strong v-if="screen.number" id="qr-number">{{ screen.number }}</strong>
            </div>
          </div>
          <template v-if="!phone">
            <div v-if="screen.initial" :hidden="backup === null">
              <button
                v-if="backup"
                type="button"
                class="af-action"
                :disabled="busy"
                @click="run(true)"
              >
                Unlock with passkey
              </button>
              <details id="manual-key" :open="backup === false">
                <summary>
                  {{ backup === false ? 'Use your recovery key' : 'Use your recovery key instead' }}
                </summary>
                <form method="post" @submit.prevent="run()">
                  <input type="hidden" name="username" autocomplete="username" :value="username" />
                  <label for="recovery">Sync recovery key</label>
                  <input
                    ref="recovery"
                    id="recovery"
                    type="password"
                    autocomplete="current-password"
                    placeholder="Autofill or paste your saved key"
                    :aria-describedby="error ? 'pair-error' : undefined"
                    :readonly="busy"
                  />
                  <KeyFile :field="recovery" :disabled="busy" />
                  <button type="submit" class="af-action" id="qr-action" :disabled="busy">
                    {{ busy ? 'Unlocking Sync…' : 'Show QR code' }}
                  </button>
                </form>
              </details>
            </div>
            <canvas
              ref="canvas"
              width="320"
              height="320"
              :hidden="!screen.qr"
              id="qr-image"
              aria-label="Scan with Firefox on your mobile device"
            />
            <p v-if="screen.qr" class="countdown">
              Leave this page open. The code refreshes automatically.<br />
              Pairing expires in
              <span role="timer"
                >{{ Math.floor(seconds / 60) }}:{{ String(seconds % 60).padStart(2, '0') }}</span
              >
            </p>
          </template>
          <button
            v-if="screen.label"
            type="button"
            class="af-action"
            id="qr-action"
            :aria-describedby="screen.number ? 'qr-step' : undefined"
            :disabled="busy"
            @click="run()"
          >
            {{ busy && screen.initial ? 'Connecting…' : screen.label }}
          </button>
          <output id="pair-error" aria-live="polite">{{ error }}</output>
        </template>
      </div>
      <noscript>Turn on JavaScript to pair your devices.</noscript>
      <template v-if="!screen.synced">
        <p class="restart" :class="{ cancel: screen.number }">
          <a v-if="phone" href="/setup#add">
            {{ screen.number ? 'Cancel pairing' : 'Pairing guide' }}
          </a>
          <a v-else href="/pair">
            {{ screen.number ? 'Cancel pairing and start over' : 'Start over' }}
          </a>
        </p>
        <p class="manual">
          <strong>Sign in manually</strong>
          <a :href="ios.signIn">iPhone or iPad</a>
          <a :href="android.signIn">Android</a>
        </p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.af-setup {
  max-width: 38rem;
  margin-top: clamp(1.25rem, 4vw, 3.5rem);
}
.af-setup > h1 {
  font-size: clamp(1.85rem, 4vw, 3rem);
  margin-bottom: 1rem;
  text-wrap: balance;
}
.pair-prerequisite {
  border-bottom: 1px solid var(--line);
  padding-bottom: 1rem;
  margin-top: 0;
  color: var(--muted);
  font-size: 0.94rem;
  line-height: 1.5;
}
.pair-prerequisite a {
  display: inline-block;
  min-height: 44px;
  padding-block: 0.45rem;
}
#manual-key {
  padding-top: 0.5rem;
}
#manual-key summary {
  padding-block: 0.55rem;
  min-height: 44px;
  margin-bottom: 0.4rem;
}
#manual-key[open] summary {
  color: var(--ink);
}
#manual-key summary:is(:hover, :focus-visible) {
  text-decoration: underline;
}
#recovery {
  font: inherit;
}
.pair-prerequisite code {
  display: block;
  width: fit-content;
  overflow-wrap: anywhere;
  max-width: 100%;
  margin-top: 0.35rem;
  background: var(--soft);
  padding: 0.2rem 0.45rem;
  border-radius: 0.4rem;
  font-size: 0.9rem;
  user-select: all;
}
.safety {
  display: block;
  padding: 0.55rem 0.75rem;
  border-inline-start: 3px solid var(--action-primary);
  background: light-dark(#fff3e9, #382937);
}
#qr-step h2 {
  font-size: clamp(1.3rem, 3vw, 1.65rem);
  letter-spacing: -0.03em;
  margin-bottom: 0.5rem;
}
#qr-step p {
  margin-top: 0;
}
.waiting p {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  padding: 0.8rem;
  background: var(--soft);
  border-radius: 0.8rem;
}
.waiting svg {
  flex: none;
  margin-top: 0.15em;
  color: var(--accent);
}
.af-action {
  min-height: 44px;
}
.restart.cancel a:is(:hover, :focus-visible) {
  background: var(--soft);
  border-color: currentColor;
}
.countdown {
  text-align: center;
  color: var(--muted);
}
.restart a {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.restart.cancel a {
  padding: 0.45rem 1rem;
  border: 1px solid var(--border);
  border-radius: 2rem;
  text-decoration: none;
}
.manual {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 1rem;
  padding-top: 0.6rem;
  border-top: 1px solid var(--line);
}
.manual a {
  min-height: 44px;
  padding-block: 0.55rem;
}
@media (max-width: 32rem) {
  .af-setup {
    margin-block: 1rem 2rem;
    font-size: 0.95rem;
    line-height: 1.5;
  }
  #qr-screen {
    padding: 0.9rem;
    border-radius: 1rem;
  }
  .pair-prerequisite {
    padding-bottom: 0.75rem;
  }
  .restart {
    margin-block: 0.6rem;
    text-align: center;
  }
  .restart.cancel a,
  .manual strong,
  #qr-controls button.af-action {
    width: 100%;
  }
}
#qr-image:not([hidden]),
#qr-number {
  display: block;
  margin: 1rem auto;
  max-width: 100%;
}
#qr-image {
  border-radius: 12px;
  height: auto;
  box-shadow: 0 0 0 1px var(--line);
}
#qr-number {
  text-align: center;
  font: bold clamp(1.5rem, 8vw, 2rem) monospace;
  letter-spacing: 0.16em;
  color: var(--af-accent);
  background: var(--paper);
  border-radius: 0.75rem;
  padding: 0.6rem 0;
}
#qr-screen [role='timer'] {
  display: inline-block;
  min-width: 5ch;
  color: var(--ink);
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;
  background: var(--soft);
  border-radius: 0.5rem;
  padding: 0.1rem 0.45rem;
}
#qr-screen.synced {
  padding: 0;
  overflow: hidden;
  background: #101733;
  color: #fff;
  text-align: center;
}
.pair-success {
  padding-bottom: 2rem;
}
.pair-success img {
  display: block;
  width: 100%;
  height: auto;
  margin-bottom: 1.5rem;
}
.pair-success h1 {
  font-size: clamp(2rem, 6vw, 3.2rem);
}
.pair-success p {
  color: #d9e2ff;
  max-width: 29rem;
  margin: 1rem auto;
  padding: 0 1.25rem;
}
.pair-success .confirmed {
  color: inherit;
  font-weight: 700;
}
.confirmed span {
  color: var(--action-primary);
}
@media (prefers-reduced-motion: no-preference) {
  #qr-step > div,
  #manual-key[open] form,
  #qr-action,
  .pair-success .confirmed {
    animation: arrive 160ms ease-out;
  }
  #manual-key summary,
  .restart.cancel a {
    transition:
      color 160ms ease-out,
      background-color 160ms ease-out,
      border-color 160ms ease-out;
  }
  .pair-success img {
    animation: liftoff 200ms ease-out both;
  }
  .pair-success h1 {
    position: relative;
  }
  .pair-success h1::before {
    content: '';
    position: absolute;
    bottom: 100%;
    left: calc(50% - 0.6rem);
    width: 1.2rem;
    height: 1.2rem;
    background: var(--action-primary);
    clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
    animation: spark 200ms ease-out both;
  }
}
@keyframes arrive {
  from {
    opacity: 0.7;
    transform: translateY(3px);
  }
}
@keyframes spark {
  0%,
  100% {
    opacity: 0;
    transform: scale(0.35);
  }
  45% {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes liftoff {
  from {
    opacity: 0.7;
    transform: translateY(0.65rem);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
