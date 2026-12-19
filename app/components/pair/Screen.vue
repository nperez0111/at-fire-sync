<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import KeyFile from '../keys/KeyFile.vue'
import { pairingPolling } from '../../../src/client/pair-polling.js'
import { post } from '../../../src/client/form.js'
import { derive, encrypt } from '../../../src/client/keys.js'
import { firefox, deliver } from '../../../src/client/webchannel.js'
import { supported, unlock } from '../../../src/client/passkey.js'
import { recalled, remember } from '../../../src/client/session.js'
import { comparisonNumber, drawQR, type Mobile } from './qr'
import { takePairing } from './fragment'

const props = defineProps<{ phone?: boolean; username?: string; binding?: string }>()
const recovery = ref<HTMLInputElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const polling = pairingPolling(props.phone)
const seconds = ref(0)
const busy = ref(false)
const backup = shallowRef<Parameters<typeof unlock>[0] | false | null>(null)
const error = ref('')
type Screen = {
  initial?: boolean
  message?: string
  qr?: boolean
  synced?: boolean
  number?: string
  label?: string
}
const screen = shallowRef<Screen>({
  initial: true,
  message: props.phone
    ? 'Continue only if you scanned the QR code on your own computer.'
    : 'Unlock Sync on this computer to see your QR code.',
  label: props.phone ? 'Continue' : undefined,
})

// Keep approval callbacks out of reactive and SSR state.
let confirm: (() => Promise<void>) | undefined
const restart = 'Start over to pair a device.'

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

async function scan() {
  const { id, key } = takePairing() ?? {}
  if (!id || !key) throw Error('In Firefox Settings, tap “Ready to Scan” and scan a new QR code.')
  const { ticket, name, account, mobile } = await post('/pair/join', {
    id,
    key,
    query: location.search,
  })
  if (!polling.active) return
  const number = await comparisonNumber(key, mobile)
  if (!polling.active) return
  screen.value = {
    number,
    message: 'Approve on your computer only if both devices show this number.',
  }
  const result = await polling.poll('/pair/receive', { id, ticket }, 'code', undefined)
  if (!polling.active) return
  screen.value = {
    number,
    message: `Sync approved for ${name}. Continue only if the numbers matched on your own devices.`,
    label: 'Finish signing in',
  }
  confirm = async () => {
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
      () => finish('Pairing expired. Start over for a new code.'),
    )
    if (!status.key || !polling.active || !canvas.value) return
    previous = key
    key = status.key
    drawQR(canvas.value, id, key)
    screen.value = {
      qr: true,
      message:
        'On your phone or tablet, open Firefox Settings, tap “Ready to Scan” and scan this QR code.',
    }
  }
  update(channel)
  const result = await polling.poll('/pair/status', { id }, 'mobile', update)
  if (!polling.active) return
  const mobile: Mobile = result.mobile
  const used = result.usedPrevious ? previous : key
  if (!used) throw Error('Pairing expired. Start over for a new code.')
  const number = await comparisonNumber(used, mobile)
  if (!polling.active) return
  if (canvas.value) canvas.value.width = 0
  screen.value = {
    number,
    message: 'Approve only if this number matches the one on your phone or tablet.',
    label: 'Numbers match — approve',
  }
  confirm = async () => {
    const jwe = await encrypt(mobile, kid, k)
    if (!polling.active) return
    const { receipt } = await post('/pair/approve', { id, challenge: mobile.code_challenge, jwe })
    await waitForSync(receipt)
  }
}

async function waitForSync(receipt: string) {
  if (!polling.active) return
  screen.value = {
    message: props.phone
      ? 'Waiting for Firefox to start syncing…'
      : 'Finish signing in on your phone or tablet. This page will update when it syncs.',
  }
  const synced = await polling.waitForSync(receipt)
  if (!polling.active) return
  if (synced) {
    clear()
    screen.value = { synced: true }
  } else {
    finish(
      'We couldn’t confirm the first sync. On your phone or tablet, open Firefox Settings → Sync and tap Sync Now.',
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
    <p class="af-kicker">AT Fire Sync / Pairing</p>
    <h1>{{ phone ? 'Connect this device' : 'Pair a phone or tablet' }}</h1>
    <div class="af-panel" id="qr-screen" :data-account-binding="binding">
      <div id="qr-controls">
        <section v-if="screen.synced" class="pair-success orbit-arrival" role="status">
          <img src="/flight.svg" alt="" width="1000" height="454" />
          <h2>You’re in orbit!</h2>
          <p>Your first sync is complete. Pick up where you left off on either device.</p>
          <p v-if="phone">You can close this tab.</p>
          <a v-else class="af-action" href="/settings/clients">View your devices →</a>
        </section>
        <template v-else>
          <p id="qr-step" aria-live="polite">
            {{
              !phone && screen.initial && backup === null
                ? 'Preparing your QR code…'
                : screen.message
            }}
          </p>
          <p v-if="screen.qr">
            Valid for
            <span role="timer"
              >{{ Math.floor(seconds / 60) }}:{{ String(seconds % 60).padStart(2, '0') }}</span
            >
            · Refreshes automatically
          </p>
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
                    :readonly="busy"
                  />
                  <KeyFile :field="recovery" :disabled="busy" />
                  <button type="submit" class="af-action" id="qr-action" :disabled="busy">
                    Show QR code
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
          </template>
          <strong id="qr-number">{{ screen.number }}</strong>
          <button
            v-if="screen.label"
            type="button"
            class="af-action"
            id="qr-action"
            :disabled="busy"
            @click="run()"
          >
            {{ screen.label }}
          </button>
          <output aria-live="polite">{{ error }}</output>
        </template>
      </div>
      <noscript>Turn on JavaScript to pair your devices.</noscript>
      <p><a :href="phone ? '/setup' : '/pair'">{{ phone ? 'Setup guide' : 'Start over' }}</a></p>
    </div>
  </div>
</template>

<style scoped>
#qr-image:not([hidden]),
#qr-number {
  display: block;
  margin: 1rem auto;
  max-width: 100%;
  text-align: center;
  font: bold 2rem monospace;
  letter-spacing: 0.16em;
}
#qr-image {
  border-radius: 12px;
}
#qr-screen [role='timer'] {
  display: inline-block;
  width: 4ch;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.af-setup:has(.pair-success) > :is(h1, .af-kicker),
#qr-screen:has(.pair-success) > p {
  display: none;
}
#qr-screen:has(.pair-success) {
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
.pair-success h2 {
  font-size: clamp(2rem, 6vw, 3.2rem);
}
.pair-success p {
  color: #d9e2ff;
  max-width: 29rem;
  margin: 1rem auto;
  padding: 0 1.25rem;
}
@media (prefers-reduced-motion: no-preference) {
  .orbit-arrival {
    position: relative;
    overflow: hidden;
  }
  .orbit-arrival img {
    animation: liftoff 1.1s cubic-bezier(0.2, 0.85, 0.3, 1.1) both;
  }
  .orbit-arrival h2 {
    animation: liftoff 0.7s 0.25s both;
  }
  .orbit-arrival::after {
    content: '';
    pointer-events: none;
    position: absolute;
    top: 38%;
    left: 50%;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    box-shadow:
      3em -6em #ff985c,
      -5em -4em #ffdd88,
      8em 2em #ff985c,
      -8em 1em #9ceaff,
      5em 5em #fff,
      -4em 6em #ff985c,
      10em -4em #9ceaff,
      -10em -6em #fff,
      -9em 5em #ffdd88;
    animation: stardust 1.35s 0.35s ease-out both;
  }
}
@keyframes liftoff {
  from {
    opacity: 0;
    transform: translateY(3rem) scale(0.84);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes stardust {
  from {
    opacity: 0;
    transform: scale(0.1) rotate(-25deg);
  }
  25% {
    opacity: 1;
  }
  to {
    opacity: 0;
    transform: scale(1.7) rotate(15deg);
  }
}
</style>
