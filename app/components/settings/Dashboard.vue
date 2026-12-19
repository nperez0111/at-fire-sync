<script setup lang="ts">
import type { SettingsData, SyncStatus } from '../../../shared/settings'
import Devices from './Devices.vue'
import Timestamp from './Timestamp.vue'

const { account, clientsFirst } = defineProps<{ account: SettingsData; clientsFirst?: boolean }>()
const status = computed(() => account.status)
const entries = computed(() =>
  Object.entries(status.value.collections ?? {}).sort((a, b) => b[1].bytes - a[1].bytes),
)
const records = computed(() => entries.value.reduce((sum, [, row]) => sum + row.count, 0))
const total = computed(() => entries.value.reduce((sum, [, row]) => sum + row.bytes, 0))
const failed = computed(() => {
  const { lastFailure, lastSuccess, error } = status.value
  return !!error && !!lastFailure && lastFailure >= (lastSuccess ?? 0)
})
const numbers = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })

function size(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let unit = 0
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024
    unit++
  }
  return `${numbers.format(bytes)} ${units[unit]}`
}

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
  <div class="af-setup af-account dashboard">
    <section v-if="account.welcome" class="orbit-welcome" role="status">
      <div>
        <h2>You’re in orbit!</h2>
        <p>
          Firefox is syncing with your AT Protocol Space. You can close this tab and keep browsing.
        </p>
        <a href="/setup#add">Add another device →</a>
      </div>
      <img src="/flight.svg" alt="" width="1000" height="454" />
    </section>
    <div class="af-row dashboard-heading">
      <div>
        <p class="af-kicker">Account &amp; devices</p>
        <h1><bdi>{{ account.name }}</bdi></h1>
      </div>
      <div class="af-row">
        <a class="af-small" :href="clientsFirst ? '#overview' : '#devices'">
          {{ clientsFirst ? 'Sync overview' : `Manage devices (${account.devices.length})` }}
        </a>
        <a v-if="account.linked && !account.welcome" class="af-small" href="/setup#add"
          >Add another device →</a
        >
      </div>
    </div>
    <p v-if="account.change" role="status">
      <bdi>{{ account.change.name }}</bdi>
      {{
        account.change.disconnected
          ? 'disconnected. New Sync requests from this device are blocked immediately.'
          : 'renamed.'
      }}
    </p>
    <Devices v-if="clientsFirst" :devices="account.devices" :linked="account.linked" />
    <div id="overview">
      <section class="af-panel storage">
        <h2>Synced data</h2>
        <a href="/bookmarks">Manage bookmarks</a>
        <dl class="statistics">
          <div>
            <dt>Sync payload</dt>
            <dd>
              {{
                status.bytes !== undefined
                  ? size(status.bytes)
                  : status.collections
                    ? size(total)
                    : '—'
              }}
            </dd>
          </div>
          <div>
            <dt>Sync records</dt>
            <dd>{{ status.collections ? numbers.format(records) : '—' }}</dd>
          </div>
          <div>
            <dt>Collections</dt>
            <dd>{{ status.collections ? entries.length : '—' }}</dd>
          </div>
        </dl>
        <template v-if="entries.length">
          <table>
            <thead>
              <tr>
                <th>Collection</th>
                <th>Records</th>
                <th>Size</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="[key, row] in entries" :key="key">
                <th scope="row">
                  <bdi>{{ key }}</bdi>
                  <small>Modified: <Timestamp :seconds="row.modified" /></small>
                </th>
                <td>{{ numbers.format(row.count) }}</td>
                <td>
                  {{ size(row.bytes) }}
                  <progress
                    :aria-label="`${key} share of payload`"
                    :value="row.bytes"
                    :max="total || 1"
                  />
                </td>
              </tr>
            </tbody>
          </table>
          <p>
            Sizes are the last reported UTF-8 payload sizes for each collection. They exclude
            indexing and other storage overhead. Your AT provider sets your Space’s storage
            allowance.
          </p>
        </template>
        <p v-else>
          {{
            status.collections
              ? 'No collections in the last snapshot.'
              : 'Usage will appear after Firefox syncs with your Space.'
          }}
        </p>
      </section>
      <div class="account-info">
        <section class="af-panel connection">
          <h2>Connection</h2>
          <strong :class="{ attention: failed || !account.linked }">
            {{
              !account.linked
                ? 'Sync not set up'
                : failed
                  ? 'Last sync request failed'
                  : status.lastSuccess
                    ? 'Last sync request succeeded'
                    : 'Waiting for first sync'
            }}
          </strong>
          <p v-if="account.linked">Firefox Space linked</p>
          <p v-else><a href="/setup">Set up Firefox Sync</a></p>
          <dl>
            <dt>Last successful request</dt>
            <dd><Timestamp :seconds="status.lastSuccess" /></dd>
            <template v-if="status.lastFailure">
              <dt>Last failed attempt</dt>
              <dd><Timestamp :seconds="status.lastFailure" /></dd>
            </template>
          </dl>
          <p v-if="failed && status.error">{{ guidance[status.error] }}</p>
          <p v-if="account.linked && !(failed && status.error === 'format')">
            Choose Sync Now in Firefox, then
            <a :href="clientsFirst ? '/settings/clients' : '/settings'">refresh this page</a> to see
            the latest result.
          </p>
        </section>
        <section class="af-panel">
          <h2>Security</h2>
          <details>
            <summary>Account identifier</summary>
            <code>{{ account.did }}</code>
          </details>
          <p>Use a passkey to unlock Sync. Keep your recovery key as a backup.</p>
          <p><a href="/reset">Forgot your recovery key?</a></p>
          <p v-if="account.linked"><a href="/settings/recovery">Passkeys &amp; recovery</a></p>
          <form method="post" action="/settings/logout">
            <button class="af-small">Sign out of this browser</button>
          </form>
          <p>Signing out here keeps Firefox devices connected.</p>
          <p><a class="danger" href="/settings/delete">Delete AT Fire Sync account</a></p>
        </section>
      </div>
    </div>
    <Devices v-if="!clientsFirst" :devices="account.devices" :linked="account.linked" />
  </div>
</template>

<style scoped>
.dashboard .danger {
  color: var(--error);
}
.dashboard {
  width: min(90%, 65rem);
  max-width: none;
  margin-block: 2rem 4rem;
  font-variant-numeric: tabular-nums;
}
.dashboard .dashboard-heading {
  margin-bottom: 1.65rem;
}
.dashboard h1 {
  font-size: clamp(1.7rem, 5vw, 2.6rem);
  line-height: 1.15;
}
.dashboard > p[role='status'] {
  background: var(--soft);
  color: var(--af-accent);
  border-left: 4px solid;
  padding: 0.75rem 1rem;
  border-radius: 0.5rem;
  font-weight: 600;
}
.dashboard :deep(.af-small),
summary {
  min-height: 2.75rem;
}
summary {
  padding-block: 0.65rem;
  margin-bottom: 0;
}
summary:hover {
  text-decoration: underline;
}
details code {
  font-size: 0.93rem;
  user-select: all;
}
.orbit-welcome {
  display: grid;
  grid-template-columns: 1fr 1.15fr;
  align-items: center;
  overflow: hidden;
  border: 1px solid #35456d;
  border-radius: 1.5rem;
  background: #101733;
  color: #fff;
  margin-bottom: 2rem;
}
.orbit-welcome > div {
  padding: clamp(1.4rem, 3vw, 2.4rem);
}
.dashboard .orbit-welcome h2 {
  font-size: clamp(2rem, 4vw, 3rem);
  letter-spacing: -0.055em;
  color: white;
}
.dashboard .orbit-welcome p {
  color: #d9e2ff;
  margin: 0.6rem 0 1.1rem;
}
.dashboard .orbit-welcome a {
  color: #ff985c;
  font-weight: 650;
}
.orbit-welcome img {
  width: 100%;
  height: auto;
  align-self: end;
}
@media (max-width: 46rem) {
  .orbit-welcome {
    grid-template-columns: 1fr;
    text-align: center;
  }
}
.dashboard-heading .af-kicker {
  margin: 0 0 0.4rem;
}
.dashboard h1,
.dashboard h2,
.dashboard dl,
.dashboard dd {
  margin: 0;
}
.dashboard h2 {
  font-size: 1.5rem;
}
.dashboard #overview,
.dashboard .account-info {
  display: grid;
  gap: 1rem;
  align-items: start;
}
.dashboard #overview {
  grid-template-columns: minmax(0, 1.7fr) minmax(18rem, 1fr);
  margin-block: 1.5rem;
}
.dashboard #devices,
.dashboard #overview {
  scroll-margin-top: 1rem;
}
.dashboard #overview .af-panel {
  padding: clamp(1rem, 2.8vw, 1.75rem);
  font-size: 0.9rem;
}
.dashboard #overview p,
.dashboard dt,
.dashboard small {
  color: var(--muted);
}
.dashboard #overview p {
  margin: 0.6rem 0 0;
}
.dashboard dt {
  font-size: 0.82rem;
  margin-top: 0.8rem;
}
.dashboard dd {
  font-weight: 600;
}
.dashboard .statistics {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1fr;
  gap: 0.5rem;
  background: var(--soft);
  border-radius: 0.9rem;
  padding: 1.2rem;
  margin: 1.2rem 0;
}
.statistics dt {
  margin: 0;
}
.statistics dd {
  font: bold clamp(1.25rem, 2.6vw, 2rem) var(--sans);
  color: var(--accent);
  letter-spacing: -0.05em;
}
.storage table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  text-align: right;
}
.storage th:first-child {
  width: 54%;
  text-align: left;
}
.storage th,
.storage td {
  padding: 0.75rem 0;
  border-bottom: 1px solid var(--line);
}
.storage thead {
  color: var(--muted);
  font-size: 0.82rem;
}
.storage small {
  display: block;
  font-weight: 400;
}
.storage progress {
  display: block;
  margin: 0.25rem 0 0 auto;
  width: 85%;
  height: 0.4rem;
  accent-color: var(--accent);
}
.connection strong {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  color: var(--accent);
  margin-top: 1rem;
}
.connection strong::before {
  content: '';
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 4px var(--soft);
}
.connection strong.attention {
  color: var(--error);
}
.account-info form {
  margin-top: 1rem;
}
@media (max-width: 860px) {
  .dashboard #overview {
    grid-template-columns: minmax(0, 1fr);
  }
  .account-info {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  }
}
@media (max-width: 520px) {
  .dashboard .statistics {
    grid-template-columns: repeat(2, 1fr);
    padding: 0.9rem;
  }
  .statistics div:first-child {
    grid-column: 1 / -1;
  }
  .storage th:first-child {
    width: 44%;
  }
  .storage table {
    font-size: 0.82rem;
  }
}
</style>
