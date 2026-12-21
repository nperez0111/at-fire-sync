<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { openDevices } from '../../../src/client/devices'
import { useLibraryUnlock } from '../../composables/useLibraryUnlock'
import DeviceMark from '../devices/DeviceMark.vue'
import { elapsed } from './elapsed'
import { deviceAnchor } from '../../../src/client/device-identity'
import { useOverview } from './useOverview'

const { account, browser, unlocked } = useOverview()
type Preview = {
  anchor: string
  name: string
  browser: string
  type: string
  updated?: Date
}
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
      const { devices, skipped, tabsUnavailable } = await openDevices(prepared, signal, (message) => {
        if (!signal.aborted) invalidate(message)
      })
      signal.throwIfAborted()
      // Discard tab contents and write capabilities. Only publish the projection
      // after the unlock controller's final verification (ready).
      const rows = await Promise.all(
        devices.map(async ({ id, name, browser, type, modified }) => ({
          anchor: await deviceAnchor(prepared.did, id),
          name,
          browser,
          type,
          updated: modified ? new Date(modified * 1000) : undefined,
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

const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => (now.value = Date.now()), 60_000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <section id="devices" class="overview-devices" aria-labelledby="overview-devices-title">
    <h2>
      <a class="heading" href="/devices" aria-label="Devices — show all">
        <span id="overview-devices-title">Devices</span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </a>
    </h2>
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
              <small v-if="device.updated">
                Updated
                <time
                  :datetime="device.updated.toISOString()"
                  :title="device.updated.toLocaleString()"
                >
                  {{ elapsed(device.updated, now) }}
                  <span class="sr-only"> ({{ device.updated.toLocaleString() }})</span>
                </time>
              </small>
              <small v-else>Update time unavailable</small>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </a>
        </li>
      </ul>
      <p v-else-if="!result.skipped" role="status">
        No devices yet. Choose Sync Now in Firefox, then reload this page.
      </p>
      <button v-if="result.devices.length > limit" class="af-small more" type="button" @click="showMore">
        Show more devices ({{ result.devices.length - limit }} left)
      </button>
      <p v-if="result.skipped" role="status">Some records couldn’t be read. Open Devices for details.</p>
      <p v-if="result.tabsUnavailable" role="status">
        Tabs couldn’t load. Update times reflect device records only.
      </p>
    </template>
    <div v-else class="failure">
      <p role="status">Couldn’t load devices.</p>
      <button type="button" class="af-small" @click="start('auto')">Try again</button>
    </div>
    <div class="actions">
      <a class="pair" href="/pair">
        <svg class="qr" width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path
            fill-rule="evenodd"
            d="M1 1h8v8H1zM3 3v4h4V3zM11 1h8v8h-8zM13 3v4h4V3zM1 11h8v8H1zM3 13v4h4v-4z"
          />
          <path d="M4 4h2v2H4zM14 4h2v2h-2zM4 14h2v2H4zM11 11h4v2h-2v2h-2zM17 11h2v4h-2zM15 15h2v2h-2zM11 17h4v2h-4zM17 17h2v2h-2z" />
        </svg>
        Pair via QR
      </a>
    </div>
  </section>
</template>

<style scoped src="./overview-devices.css"></style>
