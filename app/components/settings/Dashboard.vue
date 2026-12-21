<script setup lang="ts">
import type { SettingsData, SyncStatus } from '../../../shared/settings'
import { provideOverview } from './useOverview'
import OverviewRecovery from './OverviewRecovery.vue'
import OverviewTabs from './OverviewTabs.vue'
import OverviewDevices from './OverviewDevices.vue'
import OverviewHeading from './OverviewHeading.vue'
import SpaceIssue from './SpaceIssue.vue'
import Timestamp from './Timestamp.vue'
import Icon from '../library/Icon.vue'
import { numbers, size } from './storage'

const { account } = defineProps<{ account: SettingsData }>()
const { info, status, loading, retry, unlocked, now } = provideOverview(() => account)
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
onMounted(() => {
  breakpoint = window.matchMedia('(max-width: 780px)')
  updateLayout()
  breakpoint.addEventListener('change', updateLayout)
})
onBeforeUnmount(() => {
  breakpoint.removeEventListener('change', updateLayout)
})

const success = computed(() => account.linked && status.value.lastSuccess)
const updated = computed(() => success.value || info.value.latest)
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
      <div class="heading-copy">
        <h1>Overview</h1>
        <p v-if="updated">
          {{ success ? 'Last successful Sync request' : 'Sync data last updated' }}:
          <Timestamp :seconds="updated" :now="now" />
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
            <OverviewHeading href="/settings/account#data" label="Storage — view by collection">
              Storage
            </OverviewHeading>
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

<style scoped>
.dashboard {
  --overview-gap: clamp(16px, 1.6vw, 22px);
  --overview-inset: clamp(16px, 1.65vw, 22px);
  container-type: inline-size;
  width: min(100%, 1376px);
  padding: clamp(14px, 1.5vw, 20px) clamp(14px, 2.4vw, 32px);
  margin: 0 auto;
  font: 15px/1.45 var(--sans);
  font-variant-numeric: tabular-nums;
}
.dashboard :deep(:focus) {
  scroll-margin-block-start: var(--overview-header, 8px);
}
.dashboard,
.panels {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--overview-gap);
}
.tile,
.shortcuts a {
  min-width: 0;
  padding: var(--overview-inset);
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--panel);
  overflow-wrap: anywhere;
}
.storage-stack {
  display: flex;
  flex-direction: column;
  gap: var(--overview-gap);
  container-type: inline-size;
}
.tabs-tile,
.devices-tile {
  align-self: start;
}
.tabs-tile {
  container-type: inline-size;
}
.shortcuts {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: var(--overview-gap);
  flex: 1 0 auto;
  max-height: 84px;
}
.shortcuts a {
  display: flex;
  align-items: center;
  gap: clamp(4px, 1.5cqi, 10px);
  padding: 6px clamp(6px, 2cqi, 14px);
  min-height: 56px;
  border-radius: 14px;
  font-size: clamp(14px, 3.2cqi, 17px);
  font-weight: 650;
  line-height: 1.25;
  color: var(--ink);
  text-decoration: none;
}
.shortcuts img {
  width: clamp(24px, 10cqi, 50px);
  height: auto;
  scale: 1.24;
  filter: saturate(1.3) contrast(1.12);
}
.shortcuts a:is(:hover, :focus-visible) svg {
  color: var(--accent);
}
.shortcuts svg {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--muted);
  margin-left: auto;
  width: clamp(14px, 3.5cqi, 18px);
  height: auto;
}
.shortcuts a:is(:hover, :focus-visible) {
  background-color: var(--soft);
  border-color: var(--accent);
  color: var(--accent);
}
.shortcuts a:active {
  background-color: color-mix(in srgb, var(--accent) 16%, var(--panel));
}
.shortcuts a:focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: -3px;
}
@container (max-width: 340px) {
  .shortcuts a {
    gap: 3px;
    padding-inline: 4px;
  }
  .shortcuts img {
    width: 24px;
  }
}
@container (max-width: 288px) {
  .shortcuts {
    grid-auto-flow: row;
    max-height: none;
  }
}
.recovery-tile {
  padding-bottom: 10px;
}
.storage {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 14px;
  container-type: inline-size;
}
.usage {
  width: 100%;
  display: grid;
  grid-template-columns: 1.25fr 1fr 0.85fr;
  align-items: start;
  gap: 12px;
}
.usage div {
  display: flex;
  flex-direction: column-reverse;
  gap: 4px;
}
.usage div + div {
  border-inline-start: 1px solid var(--line);
  padding-inline-start: clamp(10px, 3cqi, 24px);
}
.usage dt,
.storage p {
  color: var(--muted);
  font-size: 14px;
}
.usage dd {
  font-size: clamp(20px, 4.8cqi, 30px);
  line-height: 1.2;
  font-weight: 680;
  letter-spacing: -0.04em;
}
@media (width > 780px) {
  @container (min-width: 680px) {
    .panels {
      grid-template-columns: minmax(0, 1.45fr) minmax(320px, 1fr);
    }
  }
}
@container (max-width: 410px) {
  .usage {
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .usage div:first-child {
    grid-column: 1 / -1;
  }
  .usage div:nth-child(2) {
    border: 0;
    padding: 0;
  }
}
@media (max-width: 780px) {
  .workspace .dashboard h1 {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    overflow: hidden;
  }
}
.heading {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  justify-content: space-between;
  align-items: center;
}
.heading-copy {
  display: grid;
  gap: 5px;
  flex: 1 1 20rem;
}
@media (max-width: 780px) {
  .heading-copy {
    flex-basis: 7rem;
  }
  .heading-copy:not(:has(p)) {
    position: absolute;
  }
  .dashboard .add {
    margin-left: auto;
    padding-inline: 12px;
  }
}
@media (max-width: 350px) {
  .heading-copy:has(p) + .add {
    flex-grow: 1;
    justify-content: center;
  }
}
.dashboard h1,
.dashboard h2,
.dashboard p,
dl,
dd {
  margin: 0;
}
.dashboard h1 {
  font-size: clamp(26px, 3vw, 36px);
}
@media (width > 780px) and (height <= 540px) {
  .dashboard {
    --overview-inset: 16px;
    --overview-gap: 16px;
    padding-block: 10px;
  }
  .dashboard h1 {
    font-size: 28px;
  }
  .tabs-tile,
  .devices-tile {
    padding-top: 10px;
  }
}
.dashboard h2 {
  font-size: 20px;
}
.dashboard header p {
  font-size: 14px;
  color: var(--muted);
}
.dashboard header time {
  display: inline-block;
  font-weight: 600;
  color: var(--ink);
}
.device-guide {
  display: flex;
  align-items: center;
  gap: 16px;
  color: var(--muted);
}
.device-guide img {
  width: clamp(80px, 16vw, 140px);
  height: auto;
}
.hint {
  color: var(--muted);
  line-height: 1.55;
}
.dashboard .add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  min-height: 44px;
  border-radius: 100px;
  font-size: 14px;
  font-weight: 650;
  background: var(--action-primary);
  color: var(--action-primary-text);
  text-decoration: none;
}
.dashboard .add:is(:hover, :focus-visible) {
  background: var(--action-primary-hover);
  text-decoration: none;
}
.add::before {
  content: '';
  width: 14px;
  height: 14px;
  background:
    linear-gradient(currentColor 0 0) center / 100% 2px no-repeat,
    linear-gradient(currentColor 0 0) center / 2px 100% no-repeat;
}
.dashboard > p[role='status'],
[role='alert'] {
  background: var(--soft);
  border-left: 4px solid var(--accent);
  padding: 14px 18px;
  border-radius: 10px;
}
[role='alert'] {
  border-color: var(--error);
}
[role='alert'] p {
  margin-top: 6px;
}
.orbit-welcome {
  display: grid;
  grid-template-columns: 1fr minmax(0, 30%);
  align-items: center;
  overflow: hidden;
  border: 1px solid #35456d;
  border-radius: 1.5rem;
  background: #101733;
  color: #fff;
}
.orbit-welcome > div:first-child {
  padding: clamp(1rem, 2vw, 1.5rem);
}
.orbit-welcome .af-action {
  margin-top: 0.875rem;
}
.dashboard .orbit-welcome h2 {
  font-size: clamp(1.3rem, 3vw, 1.7rem);
  letter-spacing: -0.055em;
  color: white;
}
.dashboard .orbit-welcome p {
  color: #d9e2ff;
  margin: 0.6rem 0 0;
}
.flight {
  align-self: end;
  display: block;
  width: 100%;
  height: auto;
}
@media (prefers-reduced-motion: no-preference) {
  .shortcuts a,
  .dashboard .add {
    transition:
      background-color 160ms ease-out,
      border-color 160ms ease-out,
      color 160ms ease-out,
      scale 140ms ease-out;
  }
  .shortcuts img,
  .shortcuts svg {
    transition:
      translate 180ms ease-out,
      rotate 180ms ease-out,
      color 160ms ease-out;
  }
  .bookmarks:is(:hover, :focus-visible) img {
    translate: 0 -2px;
    rotate: -6deg;
  }
  .history:is(:hover, :focus-visible) img {
    rotate: -14deg;
  }
  .shortcuts a:is(:hover, :focus-visible) svg {
    translate: 2px 0;
  }
  .shortcuts a:active,
  .dashboard .add:active {
    scale: 0.985;
  }
  .flight {
    animation: arrive 500ms var(--motion-ease, ease-out);
  }
  @keyframes arrive {
    from {
      transform: translateY(14px);
      opacity: 0.6;
    }
  }
}
@media (max-width: 46rem) {
  .orbit-welcome {
    grid-template-columns: 1fr;
    position: relative;
  }
  .dashboard .orbit-welcome h2 {
    padding-right: 5rem;
  }
  .flight {
    position: absolute;
    width: 5rem;
    top: 0.6rem;
    right: 0.7rem;
  }
}
</style>
