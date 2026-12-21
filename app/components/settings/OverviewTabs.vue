<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useLibraryUnlock } from '../../composables/useLibraryUnlock'
import { useOverview } from './useOverview'
import { batch, matchingTabs, tabCount, tabPages, visibleDevices } from './overview-tabs'
import { CollectionConflictError } from '../../../src/client/collections/errors'

const { account, browser, unlocked, status } = useOverview()
type LoadPage = ReturnType<typeof tabPages>
let load: LoadPage | undefined
const preview = shallowRef<Awaited<ReturnType<LoadPage>>>()
const search = ref<HTMLInputElement>()
const query = ref('')
const searching = computed(() => !!query.value.trim())
const results = computed(() => matchingTabs(preview.value?.groups ?? [], query.value))
const feedback = computed(() => {
  const page = preview.value
  if (!page || !searching.value) return ''
  if (!results.value.length)
    return page.next || page.number > 1 ? 'No matching tabs on this page.' : 'No matching tabs.'
  return `Found ${tabCount({ ...page, groups: results.value })}`
})

function listState(count = batch, expanded = [true]) {
  return { count, expanded, limits: [] as number[] }
}
const browsing = ref(listState())
const filtered = ref(listState())
watch(results, (matches) => {
  if (searching.value)
    filtered.value = listState(
      matches.length,
      matches.map(() => true),
    )
})
const list = computed(() => (searching.value ? filtered.value : browsing.value))
const anyOpen = computed(() => list.value.expanded.some(Boolean))
const devices = computed(() => visibleDevices(results.value, list.value.count, list.value.limits))
const paging = ref(false)
const failure = ref<'changed' | 'offline'>()
const groups = ref<HTMLElement>()
const pageLabel = ref<HTMLElement>()

async function showDevices(expanded: boolean, returnToList = false) {
  list.value.count = results.value.length
  list.value.expanded = results.value.map(() => expanded)
  await nextTick()
  const first = groups.value?.querySelector<HTMLButtonElement>('.toggle')
  first?.focus()
  if (returnToList) first?.scrollIntoView({ block: 'start' })
}

function clearSearch() {
  query.value = ''
  search.value?.focus()
}

function resetList() {
  query.value = ''
  browsing.value = listState()
  paging.value = false
  failure.value = undefined
}

const { busy, ready, start, invalidate } = useLibraryUnlock(
  {
    get account() {
      return account.value
    },
    collection: 'tabs',
    async open(prepared, signal) {
      resetList()
      load = undefined
      preview.value = undefined
      if (status.value.collections && !status.value.collections.tabs?.count) {
        preview.value = { groups: [], number: 1, next: undefined, unreadable: false, hidden: false }
        return
      }
      const { openCollectionReader } = await import('../../../src/client/collections/reader')
      signal.throwIfAborted()
      const reader = await openCollectionReader(prepared, 'tabs', signal, () => {
        if (!signal.aborted) invalidate()
      })
      signal.throwIfAborted()
      // One page (at most 25 device records). Only publish after the unlock
      // controller has rechecked the account and saved key revision.
      const read = tabPages(reader.page, signal)
      const page = await read('first')
      signal.throwIfAborted()
      load = read
      preview.value = page
    },
  },
  browser,
  () => {
    load = undefined
    preview.value = undefined
    resetList()
  },
)

async function expand(index?: number) {
  const device = index === undefined ? undefined : devices.value[index]
  const first = device ? device.tabs.length : devices.value.length
  if (index === undefined) list.value.count += batch
  else list.value.limits[index] = first + batch
  await nextTick()
  const group = groups.value?.querySelectorAll('.device')[index ?? first]
  if (device) group?.querySelectorAll<HTMLAnchorElement>('li a')[first]?.focus()
  else group?.querySelector('button')?.focus()
}

async function move(direction: 'previous' | 'next') {
  if (!load || paging.value || !ready.value || !unlocked.value || failure.value === 'changed')
    return
  const read = load
  const trigger = document.activeElement
  paging.value = true
  failure.value = undefined
  try {
    const page = await read(direction)
    if (load !== read) return
    preview.value = page
    resetList()
  } catch (error) {
    if (load !== read) return
    paging.value = false
    failure.value = error instanceof CollectionConflictError ? 'changed' : 'offline'
  }
  await nextTick()
  const focused = document.activeElement
  if (load === read && (focused === trigger || focused === document.body)) pageLabel.value?.focus()
}
</script>

<template>
  <section class="overview-tabs" aria-labelledby="overview-tabs-title">
    <div class="title">
      <h2 id="overview-tabs-title">Open tabs</h2>
      <span v-if="unlocked && ready && preview" class="total">{{ tabCount(preview) }}</span>
      <button
        v-if="unlocked && ready && preview && preview.groups.length > 1"
        class="choose"
        :class="{ unavailable: results.length < 2 }"
        type="button"
        :disabled="paging"
        @click="showDevices(!anyOpen)"
      >
        {{ anyOpen ? 'Collapse all' : 'Expand all' }}<span class="sr-only"> devices</span>
      </button>
    </div>
    <p v-if="!unlocked" role="status">Tabs are locked.</p>
    <p v-else-if="busy" role="status">Loading open tabs…</p>
    <div v-else-if="!ready || !preview" class="failure">
      <p role="status">Couldn’t load open tabs.</p>
      <button type="button" class="af-small" @click="start('auto')">Try again</button>
    </div>
    <template v-else>
      <div v-if="preview.groups.length" class="search">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
        <input
          ref="search"
          v-model="query"
          type="search"
          aria-label="Search loaded tabs by title or domain"
          placeholder="Search title or domain"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          :disabled="paging"
          @keydown.esc="clearSearch"
        />
        <button v-if="query" type="button" aria-label="Clear tab search" @click="clearSearch">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="m6 6 12 12M6 18 18 6" />
          </svg>
        </button>
      </div>
      <p role="status" class="feedback">
        <template v-if="feedback">
          <strong>{{ feedback }}</strong>
          <span v-if="!results.length">Try fewer words or a different domain.</span>
        </template>
      </p>
      <div v-if="preview.number > 1 || preview.next" class="pager">
        <span ref="pageLabel" tabindex="-1" aria-live="polite">
          {{ paging ? 'Loading…' : `Page ${preview.number}` }}
        </span>
        <button
          type="button"
          :disabled="paging || preview.number === 1 || failure === 'changed'"
          @click="move('previous')"
        >
          Previous
        </button>
        <button
          type="button"
          :disabled="paging || !preview.next || failure === 'changed'"
          @click="move('next')"
        >
          Next
        </button>
      </div>
      <p v-if="failure === 'changed'" role="alert">
        Sync changed. <a href="/settings">Reload Overview</a> to see the latest tabs.
      </p>
      <p v-else-if="failure" role="alert">
        Couldn’t load that page. Check your connection and try again.
      </p>
      <div v-if="devices.length" :key="preview.number" ref="groups" class="groups">
        <div v-for="(device, index) in devices" :key="index" class="device">
          <h3>
            <button
              class="toggle"
              type="button"
              :aria-expanded="!!list.expanded[index]"
              @click="list.expanded[index] = !list.expanded[index]"
            >
              <bdi :title="device.name">{{ device.name }}</bdi>
              <span class="count"
                >{{ device.total }} {{ device.total === 1 ? 'tab' : 'tabs' }}</span
              >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path d="m9 5 7 7-7 7" />
              </svg>
            </button>
          </h3>
          <ul v-if="list.expanded[index]" class="item-row-group item-row-divided">
            <li v-for="(tab, i) in device.tabs" :key="i">
              <a
                class="item-row"
                :href="tab.href"
                target="_blank"
                rel="noopener noreferrer"
                referrerpolicy="no-referrer"
              >
                <span class="mark" aria-hidden="true">
                  {{ tab.site.replace(/^www\./, '')[0]?.toUpperCase() }}
                </span>
                <span class="page">
                  <bdi :title="tab.title">{{ tab.title }}</bdi>
                  <small dir="ltr">{{ tab.site }}</small>
                </span>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  <path d="M5 19 19 5M6 5h13v13" />
                </svg>
                <span class="sr-only">Opens in a new tab</span>
              </a>
            </li>
          </ul>
          <button
            v-if="list.expanded[index] && device.tabs.length < device.total"
            class="more"
            type="button"
            @click="expand(index)"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path d="M5 12h14M12 5v14" />
            </svg>
            Show more tabs
            <span class="remaining">{{ device.total - device.tabs.length }} left</span>
            <span class="sr-only"> on {{ device.name }}</span>
          </button>
          <button
            v-if="list.expanded[index] && device.tabs.length > batch && results.length > 1"
            class="choose"
            type="button"
            @click="showDevices(false, true)"
          >
            Back to device list
          </button>
        </div>
        <button v-if="devices.length < results.length" class="more" type="button" @click="expand()">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M5 12h14M12 5v14" />
          </svg>
          Show more devices
          <span class="sr-only"> with open tabs</span>
          <span class="remaining">{{ preview.groups.length - devices.length }} left</span>
        </button>
      </div>
      <p v-if="devices.length < results.length || (preview.next && !searching)" role="status">
        <template v-if="devices.length < results.length">
          Showing {{ devices.length }} of {{ preview.groups.length }} devices on this page.
        </template>
        <template v-if="preview.next">Choose Next to see more.</template>
      </p>
      <p v-if="preview.unreadable" role="status">Some tab records couldn’t be read.</p>
      <p
        v-else-if="!preview.groups.length && (preview.hidden || preview.number > 1 || preview.next)"
        role="status"
      >
        No web tabs on this page.
      </p>
      <p v-else-if="!preview.groups.length" role="status" class="empty">
        <strong>No open tabs yet.</strong> Enable Open Tabs in Firefox Sync and sync your devices.
      </p>
    </template>
  </section>
</template>

<style scoped>
.overview-tabs {
  min-width: 0;
  overflow-wrap: anywhere;
}
.title,
.failure,
.toggle,
li a {
  display: flex;
  align-items: center;
  gap: 10px;
}
.title,
.failure {
  justify-content: space-between;
  flex-wrap: wrap;
}
.title {
  min-height: 30px;
  gap: 4px 12px;
  justify-content: flex-start;
}
.title .choose {
  min-width: 7.5em;
  margin-block: -7px;
}
/* Keep the search field stationary when filtering down to one device. */
.title .unavailable {
  visibility: hidden;
}
@container (max-width: 27rem) {
  .total {
    order: 1;
    margin-right: auto;
  }
}
.search {
  position: relative;
  display: flex;
  margin-block: 14px 0;
  align-items: center;
}
.search > svg {
  position: absolute;
  left: 12px;
  pointer-events: none;
}
.search input {
  min-width: 0;
  min-height: 44px;
  background: var(--field);
  border: 1px solid var(--border);
  border-radius: 12px;
  appearance: none;
  width: 100%;
  margin: 0;
  padding: 8px 44px 8px 36px;
  color: var(--ink);
  font: 400 16px/1.4 var(--sans);
}
.search input:placeholder-shown {
  padding-right: 8px;
}
.search input::placeholder {
  color: var(--muted);
}
.search input::-webkit-search-cancel-button {
  appearance: none;
}
.search button {
  position: absolute;
  right: 0;
  display: grid;
  place-items: center;
  width: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  cursor: pointer;
}
.search button:is(:hover, :focus-visible) svg,
.search:focus-within > svg {
  color: var(--accent);
}
.search input:focus,
.search button:focus-visible,
.toggle:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}
.title h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 680;
  letter-spacing: -0.025em;
}
.total {
  font: 650 13px/1.5 var(--sans);
  color: var(--ink);
  background: var(--soft);
  border-radius: 20px;
  padding: 4px 11px;
}
.overview-tabs p {
  font-size: 14px;
  color: var(--muted);
  margin: 12px 0 0;
}
.overview-tabs .feedback:empty {
  margin: 0;
}
.empty strong {
  display: block;
  color: var(--ink);
  margin-bottom: 4px;
}
.overview-tabs .feedback:not(:empty) {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 6px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--soft);
}
.feedback strong {
  color: var(--ink);
  font-weight: 600;
}
.failure {
  margin-top: 12px;
}
.failure p {
  margin: 0;
}
.failure button {
  min-height: 44px;
}
.pager {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0 0;
  color: var(--muted);
  font-size: 14px;
}
.pager span {
  margin-right: auto;
}
.count {
  flex: none;
  margin-left: auto;
  white-space: nowrap;
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}
.pager button,
.more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  appearance: none;
  background: var(--field);
  border: 1px solid var(--border);
  border-radius: 24px;
  color: var(--accent);
  font: 650 14px/1.4 var(--sans);
  padding: 9px 14px;
  min-height: 44px;
  cursor: pointer;
}
.more {
  flex-wrap: wrap;
  width: fit-content;
  max-width: calc(100% - 16px);
  margin: 10px auto 16px;
}
.more svg {
  color: inherit;
}
.remaining {
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}
.pager button:disabled {
  background: transparent;
  border-color: var(--line);
  color: var(--muted);
  cursor: default;
}
.pager button:enabled:hover,
.more:hover,
.pager button:focus-visible,
.more:focus-visible {
  background: var(--soft);
  border-color: var(--accent);
}
.pager button:focus-visible,
.more:focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
}
.groups,
.device + .device {
  margin-top: 8px;
}
.choose {
  display: block;
  margin-left: auto;
  min-height: 44px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font: 600 13px/1.4 var(--sans);
}
.choose:is(:hover, :focus-visible) {
  background: var(--soft);
  text-decoration: underline;
}
.choose:focus-visible {
  outline-offset: -3px;
}
h3 {
  margin: 0;
}
.toggle {
  appearance: none;
  width: 100%;
  min-height: 44px;
  padding: 9px 12px;
  border: 1px solid transparent;
  cursor: pointer;
  text-align: left;
  background: var(--soft);
  color: var(--ink);
  font: 650 14px/1.4 var(--sans);
  letter-spacing: normal;
  border-radius: 8px;
}
.toggle[aria-expanded='true'] {
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
}
.toggle:is(:hover, :focus-visible) {
  border-color: var(--accent);
}
.toggle svg {
  color: var(--accent);
  stroke-width: 2.4;
}
.toggle[aria-expanded='true'] svg {
  transform: rotate(90deg);
}
h3 bdi {
  min-width: 0;
}
@container (max-width: 22rem) {
  .toggle bdi {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
.device li a {
  min-height: 44px;
  padding: 6px;
  font-weight: 550;
}
.device li a:is(:hover, :focus-visible) :is(bdi, svg) {
  color: var(--accent);
}
.device li a:focus-visible {
  background-color: var(--soft);
}
.overview-tabs :is(.toggle, .choose, .more, .pager button, .search button):enabled:active,
.device li a:active {
  background-color: color-mix(in srgb, var(--accent) 21%, var(--panel));
}
@media (prefers-reduced-motion: no-preference) {
  .overview-tabs button {
    transition:
      background-color 140ms ease-out,
      border-color 140ms ease-out;
  }
  svg,
  .page bdi {
    transition:
      color 140ms ease-out,
      transform 160ms ease-out;
  }
  .device li a:is(:hover, :focus-visible) svg {
    transform: translate(2px, -2px);
  }
  .device li a:active svg,
  .search button:active svg {
    transform: scale(0.9);
  }
}
.mark {
  flex: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  background: var(--field);
  border: 1px solid var(--line);
  border-radius: 10px;
  color: var(--accent);
}
.page {
  min-width: 0;
  flex: 1;
}
bdi,
small {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
small {
  font: 400 13px/1.5 var(--sans);
  color: var(--muted);
}
svg {
  flex: none;
  width: 16px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--muted);
}
</style>
