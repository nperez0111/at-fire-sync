<script setup lang="ts">
import type { SettingsData, SyncStatus } from '../../../shared/settings'
import { provideOverview } from './useOverview'
import OverviewRecovery from './OverviewRecovery.vue'
import OverviewTabs from './OverviewTabs.vue'
import OverviewDevices from './OverviewDevices.vue'
import SpaceIssue from './SpaceIssue.vue'
import Timestamp from './Timestamp.vue'
import Icon from '../library/Icon.vue'
import { numbers, size } from './storage'

const { account } = defineProps<{ account: SettingsData }>()
const { info, status, loading, retry, unlocked } = provideOverview(() => account)
const shortcuts = computed(() =>
  (['bookmarks', 'history'] as const).filter((name) => status.value.collections?.[name]),
)
// Move keyed tiles in DOM order so keyboard navigation follows the mobile layout.
const mobile = ref(false)
const tiles = computed(() => {
  if (!unlocked.value) return mobile.value ? ['recovery', 'storage'] : ['storage', 'recovery']
  return mobile.value
    ? ['tabs', 'devices', 'storage', 'recovery']
    : ['storage', 'recovery', 'tabs', 'devices']
})
let breakpoint: MediaQueryList
function updateLayout() {
  mobile.value = breakpoint.matches
}
const success = computed(() => account.linked && status.value.lastSuccess)
const updated = computed(() => success.value || info.value.latest)
const now = ref(0)
let timer: number
onMounted(() => {
  breakpoint = window.matchMedia('(max-width: 780px)')
  updateLayout()
  breakpoint.addEventListener('change', updateLayout)
  const tick = () => (now.value = Date.now() / 1000)
  tick()
  timer = window.setInterval(tick, 30_000)
})
onBeforeUnmount(() => {
  breakpoint.removeEventListener('change', updateLayout)
  window.clearInterval(timer)
})
const relative = computed(() => {
  if (!updated.value || !now.value) return
  const age = now.value - updated.value
  if (age < 0 || age >= 30 * 86400) return
  if (age < 60) return 'just now'
  const [unit, seconds] =
    age < 3600
      ? (['minute', 60] as const)
      : age < 86400
        ? (['hour', 3600] as const)
        : (['day', 86400] as const)
  return new Intl.RelativeTimeFormat('en').format(-Math.floor(age / seconds), unit)
})
const spark = '/flight.svg#spark'
const astronaut = '/flight.svg#astronaut'

const guidance: Record<NonNullable<SyncStatus['error']>, string> = {
  format:
    'This server can’t read the format of your saved Sync data. Ask the server operator about recovering your Space. Keep your recovery key private. Don’t reset Sync — that erases the synced copy.',
  size: 'A record or upload was too large. Try syncing again in Firefox.',
  rate: 'Your AT provider asked Firefox to slow down. Wait a few minutes before trying again.',
  authorization:
    'Space access was denied. Sign in again and approve Firefox Space access at your AT provider.',
  quota:
    'Your provider reported a quota limit. Check your storage allowance with your AT provider.',
  unavailable: 'Your Space was unavailable. Check your AT provider’s status and try again later.',
  unknown: 'Check your network and your AT provider’s availability.',
}
</script>

<template>
  <div id="overview" class="af-setup dashboard">
    <header class="heading">
      <div class="heading">
        <h1>Overview</h1>
        <p v-if="updated">
          {{ success ? 'Last successful Sync request' : 'Sync data last updated' }}
          <time
            v-if="relative"
            :datetime="new Date(updated * 1000).toISOString()"
            :title="new Date(updated * 1000).toLocaleString()"
            >{{ relative }}</time
          >
          <Timestamp v-else :seconds="updated" />
        </p>
      </div>
      <a class="add" :href="!unlocked && account.linked ? '/setup#add' : '/setup'"
        >Set up a new device</a
      >
    </header>
    <section v-if="info.welcome" class="orbit-welcome" role="status">
      <div>
        <h2>Firefox connected!</h2>
        <p>
          Your first sync has started. Keep Firefox open while the rest of your data comes through.
          You can close this tab.
        </p>
        <a v-if="info.confirmed.length >= 2" class="af-action" href="/setup#check"
          >Try a test bookmark</a
        >
      </div>
      <!-- Reuse the static symbols without the full illustration's looping drift. -->
      <svg class="flight" aria-hidden="true" viewBox="0 0 1000 454">
        <ellipse cx="500" cy="620" rx="600" ry="335" fill="#3a50ab" />
        <path
          fill="none"
          stroke="#a0b6ff"
          stroke-width="2"
          stroke-dasharray="4 7"
          d="M465 175C-110 187-87 484 592 290S838-15 588 101"
        />
        <use :href="spark" x="260" y="110" color="#ff985c" />
        <use :href="spark" x="760" y="230" color="#ff985c" />
        <use :href="spark" x="631" y="61" color="#ff985c" />
        <use :href="spark" x="880" y="193" color="#a0b6ff" />
        <use :href="spark" x="335" y="63" color="#a0b6ff" />
        <use :href="astronaut" transform="translate(512 131) rotate(16)" />
      </svg>
    </section>
    <p v-if="account.change" role="status">
      <bdi>{{ account.change.name }}</bdi>
      {{
        account.change.disconnected
          ? 'disconnected. New Sync requests from this device are blocked immediately.'
          : 'renamed.'
      }}
    </p>
    <section v-if="info.failed" role="alert">
      <h2>Last sync request failed</h2>
      <p>{{ guidance[status.error ?? 'unknown'] }}</p>
      <p v-if="info.authorized && status.error !== 'format' && !status.spaceIssue">
        Choose Sync Now in Firefox, then <a href="/settings">refresh this page</a> to see the latest
        result.
      </p>
    </section>
    <div v-if="info.newAccount" class="device-guide">
      <img
        class="art-arrival"
        src="/illustrations/empty-devices.svg"
        alt=""
        width="240"
        height="160"
      />
      <p>
        You’re signed in to the website. Choose <strong>Set up a new device</strong> to connect
        Firefox to your Space.
      </p>
    </div>
    <p v-else-if="info.waiting" class="hint">
      <strong>Waiting for Firefox.</strong> In Settings → Sync, choose <strong>Sync Now</strong>,
      then <a href="/settings">refresh this page</a>.
    </p>
    <p v-else-if="!info.confirmed.length && info.sessions.length && !info.failed" class="hint">
      Keep Firefox open, then <a href="/settings">refresh this page</a> to check for a registered
      device.
    </p>
    <p v-else-if="!info.confirmed.length && !info.sessions.length && !unlocked" class="hint">
      No synced devices on this server.
      <template v-if="status.collections"
        >Use your existing recovery key when connecting Firefox.</template
      >
    </p>
    <div class="panels">
      <template v-for="tile in tiles" :key="tile">
        <div v-if="tile === 'storage'" class="storage-stack">
          <section class="tile storage">
            <h2>
              <a
                class="storage-heading"
                href="/settings/account#data"
                aria-label="Storage — view by collection"
              >
                Storage
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
              </a>
            </h2>
            <dl class="usage">
              <div>
                <dt>Storage used</dt>
                <dd>{{ info.bytes === undefined ? '—' : size(info.bytes) }}</dd>
              </div>
              <div>
                <dt title="One item per Sync record, including metadata">Synced items</dt>
                <dd>{{ info.records === undefined ? '—' : numbers.format(info.records) }}</dd>
              </div>
              <div>
                <dt title="One type per Sync collection">Data types</dt>
                <dd>{{ info.collections ?? '—' }}</dd>
              </div>
            </dl>
            <p v-if="info.newAccount">
              Storage totals will appear after Firefox creates your Sync snapshot.
            </p>
            <SpaceIssue
              v-else-if="!status.collections"
              :issue="status.spaceIssue"
              :loading="loading"
              path="/settings"
              @retry="retry"
            />
            <p v-else-if="!info.collections">Your Space has an empty Sync snapshot.</p>
          </section>
          <div v-if="shortcuts.length" class="shortcuts">
            <a v-for="name in shortcuts" :key="name" :class="name" :href="`/${name}`">
              <img :src="`/images/overview-${name}.svg`" width="44" height="44" alt="" />
              <span>{{ name === 'bookmarks' ? 'Bookmarks' : 'History' }}</span>
              <Icon name="next" />
            </a>
          </div>
        </div>
        <div v-else-if="tile === 'recovery'" class="tile recovery-tile"><OverviewRecovery /></div>
        <div v-else-if="tile === 'tabs'" class="tile tabs-tile"><OverviewTabs /></div>
        <div v-else class="tile devices-tile"><OverviewDevices /></div>
      </template>
    </div>
  </div>
</template>

<style scoped src="./overview.css"></style>
