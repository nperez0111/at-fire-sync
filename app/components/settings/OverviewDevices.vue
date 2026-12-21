<script setup lang="ts">
import { nextTick, ref, shallowRef } from 'vue'
import { deviceAnchor } from '../../../src/client/device-identity'
import type { DeviceRecord } from '../../../src/client/devices'
import { useLibraryUnlock } from '../../composables/useLibraryUnlock'
import DeviceMark from '../devices/DeviceMark.vue'
import Icon from '../library/Icon.vue'
import OverviewHeading from './OverviewHeading.vue'
import PairLink from './PairLink.vue'
import UpdatedTime from './UpdatedTime.vue'
import { useOverview } from './useOverview'

const { account, browser, unlocked, now } = useOverview()
type Preview = Pick<DeviceRecord, 'name' | 'browser' | 'type' | 'modified'> & { anchor: string }
const result = shallowRef<{ devices: Preview[]; skipped: number; tabsUnavailable: boolean }>()
const batch = 6
const limit = ref(batch)
const { ready, busy, start, invalidate } = useLibraryUnlock(
  {
    get account() {
      return account.value
    },
    collection: 'clients',
    async open(prepared, signal) {
      const { openDevices } = await import('../../../src/client/devices')
      signal.throwIfAborted()
      const { devices, skipped, tabsUnavailable } = await openDevices(
        prepared,
        signal,
        (message) => {
          if (!signal.aborted) invalidate(message)
        },
      )
      signal.throwIfAborted()
      // Discard tab contents and write capabilities. Only publish the projection
      // after the unlock controller's final verification (ready).
      const rows = await Promise.all(
        devices.map(async ({ id, name, browser, type, modified }) => ({
          anchor: await deviceAnchor(prepared.did, id),
          name,
          browser,
          type,
          modified,
        })),
      )
      signal.throwIfAborted()
      limit.value = batch
      result.value = { devices: rows, skipped, tabsUnavailable }
    },
  },
  browser,
  () => {
    result.value = undefined
  },
)

const list = ref<HTMLUListElement>()
async function showMore() {
  const first = limit.value
  limit.value += batch
  await nextTick()
  list.value?.querySelectorAll('a')[first]?.focus()
}
</script>

<template>
  <section id="devices" class="overview-devices" aria-labelledby="overview-devices-title">
    <OverviewHeading href="/devices" label="Devices — show all">
      <span id="overview-devices-title">Devices</span>
    </OverviewHeading>
    <p v-if="!unlocked" role="status">Unlock Sync data to see devices.</p>
    <p v-else-if="busy" role="status">Loading devices…</p>
    <template v-else-if="ready && result">
      <ul
        v-if="result.devices.length"
        ref="list"
        class="item-row-group item-row-divided"
        aria-label="Devices by last update"
      >
        <li v-for="device in result.devices.slice(0, limit)" :key="device.anchor">
          <a class="device item-row" :href="`/devices#${device.anchor}`">
            <DeviceMark :device="device" />
            <span>
              <strong><bdi>{{ device.name }}</bdi></strong>
              <span class="sr-only">{{ device.browser }} {{ device.type }}</span>
              <small><UpdatedTime :seconds="device.modified" :now="now" /></small>
            </span>
            <Icon name="next" />
          </a>
        </li>
      </ul>
      <p v-else-if="!result.skipped" role="status" class="empty">
        <strong>No devices yet.</strong> Choose Sync Now in Firefox, then
        <a href="/settings">reload this page</a>.
      </p>
      <button
        v-if="result.devices.length > limit"
        class="af-small more"
        type="button"
        @click="showMore"
      >
        Show more devices ({{ result.devices.length - limit }} left)
      </button>
      <p v-if="result.skipped" role="status">
        Some records couldn’t be read. Open Devices for details.
      </p>
      <p v-if="result.tabsUnavailable" role="status">
        Tabs couldn’t load. Update times reflect device records only.
      </p>
    </template>
    <div v-else class="failure">
      <p role="status">Couldn’t load devices.</p>
      <button type="button" class="af-small" @click="start('auto')">Try again</button>
    </div>
    <div class="actions"><PairLink /></div>
  </section>
</template>

<style scoped>
.overview-devices {
  min-width: 0;
  overflow-wrap: anywhere;
  font: 14px/1.4 var(--sans);
}
.actions {
  display: flex;
  justify-content: center;
  margin-top: 20px;
}
.overview-devices p {
  margin: 12px 0;
  color: var(--muted);
}
.empty strong {
  display: block;
  color: var(--ink);
  margin-bottom: 4px;
}
.failure {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
}
.failure p {
  margin: 0;
}
.failure button,
.overview-devices .more {
  min-height: 44px;
}
.overview-devices .more {
  display: flex;
  margin: 10px auto;
}
ul {
  list-style: none;
  padding: 0;
  margin: 14px 0 0;
}
.overview-devices .device {
  --device-mark-size: 36px;
  display: grid;
  align-items: center;
  grid-template-columns: var(--device-mark-size) minmax(0, 1fr) 16px;
  gap: 8px;
  padding: 10px 6px;
}
.device:is(:hover, :focus-visible) :is(strong, svg) {
  color: var(--accent);
}
.device:focus-visible {
  background-color: var(--soft);
}
.device:active {
  background-color: color-mix(in srgb, var(--accent) 21%, var(--panel));
}
@media (prefers-reduced-motion: no-preference) {
  .device > svg,
  .device strong {
    transition:
      color 140ms ease-out,
      translate 160ms ease-out;
  }
  .device:is(:hover, :focus-visible) > svg {
    translate: 2px 0;
  }
  .device:active > svg {
    translate: 0;
  }
}
strong {
  font-size: 15px;
  font-weight: 650;
}
small {
  display: block;
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
}
.device > svg {
  width: 16px;
  color: var(--muted);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
