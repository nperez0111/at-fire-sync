<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SyncConflictError } from '../../../packages/client/index'
import {
  DeviceDeleteError,
  DeviceRefreshError,
  validDeviceName,
  type DeviceRecord,
} from '../../../src/client/devices'
import LocalSearchHeading from '../LocalSearchHeading.vue'
import { deviceAnchor } from '../../../src/client/device-identity'
import { elapsed } from '../settings/elapsed'
import DeviceMark from './DeviceMark.vue'
import Tabs from './Tabs.vue'

const props = defineProps<{
  did?: string
  devices: DeviceRecord[]
  skipped: number
  tabsUnavailable?: boolean
  rename: (id: string, name: string) => Promise<void>
  remove: (id: string) => Promise<void>
}>()
const query = ref('')
const filter = ref('All')
const editing = ref<DeviceRecord>()
const deleting = ref(false)
const draft = ref('')
const saving = ref(false)
const message = ref('')
const failure = ref('')
const list = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const name = computed(() => draft.value.trim().replace(/ +/g, ' '))
const types = computed(() => ['All', ...new Set(props.devices.map((device) => device.type))])
const now = ref(Date.now())
let timer: number
const matches = computed(() => {
  const terms = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  return props.devices.flatMap((device) => {
    if (filter.value !== 'All' && device.type !== filter.value) return []
    const text = [device.name, device.browser, device.type, device.version, device.os]
      .join(' ')
      .toLowerCase()
    const remaining = terms.filter((term) => !text.includes(term))
    const tabs = device.session?.tabs ?? []
    const results = remaining.length
      ? tabs.filter((tab) => remaining.every((term) => tab.search.includes(term)))
      : tabs
    if (remaining.length && !results.length) return []
    const updated = new Date(device.modified * 1000)
    const identity = [
      device.browser === 'Unknown browser' ? '' : device.browser,
      device.type === 'Unknown' ? '' : device.type,
    ]
      .filter(Boolean)
      .join(' ')
    return [
      {
        ...device,
        identity: identity || 'Unknown browser',
        updated: device.modified && Number.isFinite(updated.getTime()) ? updated : undefined,
        results,
        searching: !!remaining.length,
      },
    ]
  })
})

// The list mounts only after unlock and the initial read. Resolve against the
// full snapshot, then locate the row in the current filtered order.
const linkNotice = ref<'missing' | 'filtered'>()
watch([query, filter], () => {
  if (linkNotice.value === 'filtered') linkNotice.value = undefined
})
let arrival = 0
async function followDevice() {
  const turn = ++arrival
  const { did, devices } = props
  const hash = location.hash
  linkNotice.value = undefined
  if (!did || !/^#device-[\w-]{43}$/.test(hash) || editing.value) return
  const anchors: string[] = await Promise.all(devices.map(({ id }) => deviceAnchor(did, id))).catch(
    () => [],
  )
  await nextTick()
  if (
    turn !== arrival ||
    hash !== location.hash ||
    did !== props.did ||
    devices !== props.devices ||
    editing.value
  )
    return
  const device = devices[anchors.indexOf(hash.slice(1))]
  if (!device) {
    linkNotice.value = 'missing'
    return
  }
  const index = matches.value.findIndex(({ id }) => id === device.id)
  if (index < 0) {
    linkNotice.value = 'filtered'
    return
  }
  const row = list.value?.children[index]
  row?.querySelector('h2')?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'center' })
}
onMounted(() => {
  timer = window.setInterval(() => (now.value = Date.now()), 60_000)
  window.addEventListener('hashchange', followDevice)
  void followDevice()
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  arrival++
  window.removeEventListener('hashchange', followDevice)
})

async function edit(device: DeviceRecord, remove = false) {
  message.value = ''
  deleting.value = remove
  editing.value = device
  draft.value = device.name
  await nextTick()
  if (remove) list.value?.querySelector<HTMLButtonElement>('form button')?.focus()
  else list.value?.querySelector<HTMLInputElement>('form input')?.select()
}

async function close() {
  const id = editing.value?.id
  editing.value = undefined
  draft.value = ''
  await nextTick()
  const index = matches.value.findIndex((device) => device.id === id)
  const button = list.value?.querySelectorAll<HTMLButtonElement>('.more')[index]
  if (button && !button.disabled) button.focus()
  else search.value?.focus()
}

function clearSearch() {
  query.value = ''
  search.value?.focus()
}

function firstDevice(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const first = list.value?.querySelector<HTMLButtonElement>('button.tab-count, .more:enabled')
  if (!first) return
  event.preventDefault()
  first.focus()
}

function reset() {
  filter.value = 'All'
  clearSearch()
}

async function save() {
  const device = editing.value
  if (!device || saving.value) return
  if (!deleting.value && (!validDeviceName(name.value) || name.value === device.name)) return
  saving.value = true
  try {
    if (deleting.value) {
      await props.remove(device.id)
      if (!matches.value.length) reset()
      else if (types.value.length <= 2) filter.value = 'All'
      message.value = 'Device record deleted from your Space along with its synced tabs.'
    } else {
      await props.rename(device.id, name.value)
      if (!matches.value.some((row) => row.id === device.id)) reset()
      message.value = 'Device name saved in your Space.'
    }
  } catch (error) {
    failure.value =
      error instanceof DeviceDeleteError
        ? 'Synced tabs deleted. Couldn’t confirm device deletion. Reload to check the device.'
        : error instanceof DeviceRefreshError
          ? 'Change saved. Reload to see the updated list.'
          : error instanceof SyncConflictError
            ? 'Sync changed. Reload before editing this device.'
            : 'Couldn’t confirm the change. Reload and check the list before trying again.'
  } finally {
    saving.value = false
    await close()
  }
}
</script>

<template>
  <section class="devices" aria-labelledby="devices-title">
    <LocalSearchHeading heading-id="devices-title" title="Devices" />
    <div v-if="devices.length" class="tools" role="search">
      <div class="search">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
        <input
          ref="search"
          v-model="query"
          type="search"
          aria-label="Search devices, tabs or sites"
          placeholder="Devices or tabs"
          aria-describedby="devices-title-privacy"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          :disabled="!!editing"
          @keydown.down="firstDevice"
          @keydown.esc="!$event.isComposing && clearSearch()"
        />
        <button
          v-if="query"
          class="erase"
          type="button"
          aria-label="Clear search"
          :disabled="!!editing"
          @click="clearSearch"
        >
          ×
        </button>
      </div>
      <select
        v-if="types.length > 2"
        v-model="filter"
        class="control"
        :class="{ active: filter !== 'All' }"
        aria-label="Device type"
        :disabled="!!editing"
      >
        <option v-for="type in types" :key="type" :value="type">
          {{ type === 'All' ? 'All types' : type }}
        </option>
      </select>
    </div>
    <div class="summary">
      <span role="status">
        {{ matches.length.toLocaleString() }} {{ matches.length === 1 ? 'device' : 'devices' }}
        {{ query.trim() || filter !== 'All' ? 'matched' : 'in your Space' }}
        <span v-if="matches.length > 1" class="order"> · Most recent first</span>
      </span>
      <a href="/settings/clients" aria-describedby="device-access">Manage device access</a>
    </div>
    <p v-if="skipped">Skipped {{ skipped }} unreadable or unsupported records.</p>
    <p v-if="tabsUnavailable" role="alert">
      Some tabs couldn’t load. <a href="/devices">Reload devices</a> before deleting.
    </p>
    <p v-if="failure" role="alert">{{ failure }} <a href="/devices">Reload devices</a></p>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="linkNotice" role="status">
      {{
        linkNotice === 'missing'
          ? 'The linked device isn’t available in this list.'
          : 'Your filters hide the linked device.'
      }}
    </p>
    <p v-if="!devices.length" role="status">
      No devices to show yet. Sync your browser and reload this page.
    </p>
    <div v-else-if="!matches.length" class="empty">
      <h2>No matching devices</h2>
      <button type="button" @click="reset">
        {{ filter === 'All' ? 'Clear search' : 'Clear filters' }}
      </button>
    </div>
    <template v-else>
      <ul ref="list">
        <li v-for="(device, index) in matches" :key="device.id">
          <DeviceMark :device="device" />
          <div class="details">
            <h2 tabindex="-1"><bdi>{{ device.name }}</bdi></h2>
            <p>
              <strong><bdi>{{ device.identity }}</bdi></strong>
              <template v-if="device.version"> · <bdi>{{ device.version }}</bdi></template>
              <template v-if="device.os"> · <bdi>{{ device.os }}</bdi></template>
            </p>
            <p v-if="device.updated">
              Updated
              <time
                :datetime="device.updated.toISOString()"
                :title="device.updated.toLocaleString()"
              >
                {{ elapsed(device.updated, now) }}
                <span class="sr-only"> ({{ device.updated.toLocaleString() }})</span>
              </time>
            </p>
          </div>
          <Tabs
            v-if="device.session && editing?.id !== device.id"
            :key="device.searching ? 'results' : 'all'"
            :name="device.name"
            :tabs="device.results"
            :searching="device.searching"
            :hidden-count="device.session.hidden"
          />
          <div
            class="menu-slot"
            v-if="editing?.id !== device.id"
            :style="{ '--device-anchor': `--device-actions-${index}` }"
          >
            <button
              class="more"
              type="button"
              :popovertarget="`device-actions-${index}`"
              :disabled="!!editing || !!failure"
              :aria-label="`Actions for ${device.name}, ${device.identity}`"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path d="M5 12h.01M12 12h.01M19 12h.01" />
              </svg>
            </button>
            <div :id="`device-actions-${index}`" popover class="device-menu">
              <button class="rename" type="button" @click="edit(device)">Rename</button>
              <button
                class="delete"
                type="button"
                :disabled="tabsUnavailable"
                @click="edit(device, true)"
              >
                Delete
              </button>
            </div>
          </div>
          <form
            v-else-if="editing?.id === device.id"
            @submit.prevent="save"
            @keydown.esc.prevent="!saving && close()"
          >
            <template v-if="deleting">
              <strong>Delete this device and its synced tabs?</strong>
              <p id="delete-note">
                This removes the device and its synced tabs from your Space. It won’t close tabs in
                the browser or disconnect it. The device and tabs may reappear on the next sync.
              </p>
              <div class="actions">
                <button type="button" :disabled="saving" @click="close">Cancel</button>
                <button
                  class="delete"
                  type="submit"
                  :disabled="saving"
                  aria-describedby="delete-note"
                >
                  {{ saving ? 'Deleting…' : 'Delete device' }}
                </button>
              </div>
            </template>
            <template v-else>
              <label
                >Device name
                <input
                  v-model="draft"
                  required
                  autocomplete="off"
                  spellcheck="false"
                  :disabled="saving"
                  aria-describedby="rename-note"
                />
              </label>
              <p id="rename-note">
                Changes the name in your Space. The browser may restore its own name when it syncs.
              </p>
              <p v-if="!validDeviceName(name)" role="alert">
                Enter a name of 1–80 characters without control characters.
              </p>
              <div class="actions">
                <button type="button" :disabled="saving" @click="close">Cancel</button>
                <button
                  type="submit"
                  :disabled="saving || !validDeviceName(name) || name === device.name"
                >
                  {{ saving ? 'Saving…' : 'Save name' }}
                </button>
              </div>
            </template>
          </form>
        </li>
      </ul>
    </template>
    <p class="access">
      <span id="device-access">Devices may still appear here after you disconnect them.</span>
      Overview can show tab groups without a matching device record. Only tabs linked to a saved
      device appear here.
    </p>
  </section>
</template>

<style scoped src="../collection-search.css"></style>
<style scoped src="./browser.css"></style>
