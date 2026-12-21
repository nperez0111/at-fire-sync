<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SyncConflictError } from '../../../packages/client/index'
import { DeviceDeleteError, validDeviceName, type DeviceRecord } from '../../../src/client/devices'
import { CollectionRefreshError } from '../../composables/useUnlockedCollection'
import CollectionTools from '../CollectionTools.vue'
import ResultSummary from '../ResultSummary.vue'
import CollectionSearch from '../CollectionSearch.vue'
import LocalSearchHeading from '../LocalSearchHeading.vue'
import { deviceAnchor } from '../../../src/client/device-identity'
import EmptyResults from '../EmptyResults.vue'
import ResultCount from '../ResultCount.vue'
import { recordedDate } from '../settings/elapsed'
import UpdatedTime from '../settings/UpdatedTime.vue'
import { useClock } from '../settings/useClock'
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
const search = ref<InstanceType<typeof CollectionSearch>>()
const name = computed(() => draft.value.trim().replace(/ +/g, ' '))
const types = computed(() => ['All', ...new Set(props.devices.map((device) => device.type))])
const now = useClock(60_000)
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
        updated: recordedDate(device.modified),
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
  window.addEventListener('hashchange', followDevice)
  void followDevice()
})
onBeforeUnmount(() => {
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

function firstDevice(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const first = list.value?.querySelector<HTMLButtonElement>('button.tab-count, .more:enabled')
  if (!first) return
  event.preventDefault()
  first.focus()
}

function reset() {
  filter.value = 'All'
  search.value?.clear()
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
        : error instanceof CollectionRefreshError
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
  <section class="devices collection" aria-labelledby="devices-title">
    <LocalSearchHeading heading-id="devices-title" title="Devices" />
    <CollectionTools v-if="devices.length" role="search">
      <CollectionSearch
        ref="search"
        v-model="query"
        aria-label="Search devices, tabs or sites"
        placeholder="Devices or tabs"
        aria-describedby="devices-title-privacy"
        :disabled="!!editing"
        @keydown.down="firstDevice"
        @keydown.esc="!$event.isComposing && search?.clear()"
      />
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
    </CollectionTools>
    <ResultSummary>
      <ResultCount
        :count="matches.length"
        unit="device"
        :suffix="query.trim() || filter !== 'All' ? 'matched' : 'in your Space'"
      >
        <span v-if="matches.length > 1" class="order"> · Most recent first</span>
      </ResultCount>
      <a href="/settings/clients" aria-describedby="device-access">Manage device access</a>
    </ResultSummary>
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
    <EmptyResults
      v-else-if="!matches.length"
      class="outlined"
      title="No matching devices"
      clear
      :filters="filter !== 'All'"
      @reset="reset"
    />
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
            <p v-if="device.updated" class="recency">
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              <UpdatedTime :seconds="device.modified" :now="now" />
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
              title="Device actions"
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
              <button class="rename" type="button" @click="edit(device)">
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d="M15 5l4 4M4 16l13-13a2.83 2.83 0 0 1 4 4L8 20l-5 1Z" />
                </svg>
                Rename
              </button>
              <button
                class="delete"
                type="button"
                :disabled="tabsUnavailable"
                @click="edit(device, true)"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                </svg>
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
            </template>
            <div class="actions">
              <button type="button" :disabled="saving" @click="close">Cancel</button>
              <button
                v-if="deleting"
                class="delete"
                type="submit"
                :disabled="saving"
                aria-describedby="delete-note"
              >
                {{ saving ? 'Deleting…' : 'Delete device' }}
              </button>
              <button
                v-else
                type="submit"
                :disabled="saving || !validDeviceName(name) || name === device.name"
              >
                {{ saving ? 'Saving…' : 'Save name' }}
              </button>
            </div>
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

<style scoped>
.collection ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
.devices {
  container-type: inline-size;
  max-width: 58rem;
  margin: auto;
  padding: clamp(1rem, 2vw, 1.75rem) clamp(1rem, 4vw, 3rem);
  overflow-wrap: anywhere;
}
p {
  color: var(--muted);
  font-size: 0.88rem;
}
.tools,
.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.access {
  margin-block: 0.75rem;
  font-size: 0.82rem;
}
.devices .tools {
  gap: 0.5rem;
  border: 0;
  padding-bottom: 0;
}
.devices .tools .search {
  flex-basis: 10rem;
  stroke-linejoin: round;
  stroke-linecap: round;
  --search-min-height: 44px;
}
.devices .tools .control {
  height: max(44px, 2.8rem);
  border-radius: 0.8rem;
  border-color: var(--border);
  max-width: 100%;
}
.devices .tools .control.active {
  border-color: currentColor;
}
.devices .summary {
  margin-block: 0.1rem;
  font-size: 0.82rem;
}
.summary a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-weight: 600;
}
input,
button {
  color: var(--ink);
  background: var(--panel);
  font: inherit;
  border: 1px solid var(--line);
  border-radius: 0.7rem;
  min-height: 44px;
  padding: 0.5rem 0.85rem;
}
input {
  width: 100%;
  min-width: 0;
}
button {
  cursor: pointer;
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--accent);
}
button:disabled {
  cursor: default;
  opacity: 0.55;
}
button:hover:enabled,
[type='submit'] {
  background: var(--soft);
  color: var(--accent);
}
button:hover:enabled {
  border-color: var(--accent);
}
ul {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
}
li {
  position: relative;
  isolation: isolate;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 1rem;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  gap: 0.5rem 0.8rem;
  align-items: center;
  padding: 0.9rem 1rem;
}
.menu-slot {
  z-index: 1;
  grid-column: 4;
  grid-row: 1;
}
li:has(.details h2:focus) {
  border-color: var(--focus);
  box-shadow: inset 0 0 0 1px var(--focus);
}
@media (forced-colors: active) {
  li:has(.details h2:focus) {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}
.details h2:focus {
  outline: none;
}
h2 {
  font-size: 1.1rem;
  line-height: 1.35;
  letter-spacing: -0.015em;
}
strong {
  color: var(--ink);
}
.details p {
  margin-top: 0.2rem;
  font-size: 0.82rem;
  line-height: 1.4;
}
.details .recency {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  margin-top: 0.35rem;
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
}
.recency svg {
  flex: none;
  width: 0.95rem;
  height: 0.95rem;
}
.details strong {
  font-weight: 550;
  color: inherit;
}
svg {
  width: 1.8rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linejoin: round;
  stroke-linecap: round;
}
form {
  grid-column: 2 / -1;
  display: grid;
  gap: 0.55rem;
}
label {
  font-weight: 600;
}
label input {
  font-weight: 400;
  margin-top: 0.3rem;
}
.actions {
  justify-content: flex-end;
}
.more {
  display: grid;
  place-items: center;
  width: 44px;
  padding: 0;
  background: transparent;
  border-radius: 50%;
  color: var(--muted);
}
.more svg {
  width: 18px;
  height: 18px;
  stroke-width: 3.5;
}
.menu-slot:has(:popover-open) .more {
  color: var(--accent);
  background: var(--soft);
}
.device-menu {
  padding: 0.25rem;
  border: 1px solid var(--line);
  border-radius: 0.55rem;
  background: var(--panel);
  box-shadow: 0 6px 24px #10183026;
  width: 9rem;
}
@supports (top: anchor(bottom)) {
  .more {
    anchor-name: var(--device-anchor);
  }
  .device-menu {
    position-anchor: var(--device-anchor);
    margin: 0;
    inset: anchor(bottom) anchor(right) auto auto;
    position-try-fallbacks: flip-block;
  }
}
.device-menu button {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  width: 100%;
  padding: 0.25rem 0.5rem;
  font-size: 0.88rem;
  border-radius: 0.35rem;
  text-align: left;
  border-color: transparent;
}
.device-menu svg {
  width: 1.1rem;
  height: 1.1rem;
}
@media (prefers-reduced-motion: no-preference) {
  .more svg {
    transition: transform 160ms ease-out;
  }
  .menu-slot:has(:popover-open) .more svg {
    transform: rotate(90deg);
  }
}
button.delete,
button.delete:hover:enabled,
[role='alert'] {
  color: var(--error);
}
button.delete:hover:enabled {
  border-color: var(--error);
}
@container (max-width: 21rem) {
  .devices .tools .control {
    padding-inline: 0.25rem;
  }
  .devices .summary {
    font-size: 0.76rem;
  }
}
@container (max-width: 34rem) {
  .order {
    display: none;
  }
  li {
    --device-mark-size: 2.5rem;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
    padding: 0.9rem;
    gap: 0.15rem 0.6rem;
  }
  .menu-slot {
    grid-column: 3;
    margin-block-start: -2px;
  }
  form {
    grid-column: 1 / -1;
  }
}
</style>
