<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useLibraryUnlock } from '../../composables/useLibraryUnlock'
import { useOverview } from './useOverview'
import { batch, matchingTabs, tabCount, tabPages, visibleDevices } from './overview-tabs'
import { CollectionConflictError } from '../../../src/client/collections/errors'
import { openCollectionReader } from '../../../src/client/collections/reader'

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
  if (searching.value) filtered.value = listState(matches.length, matches.map(() => true))
})
const list = computed(() => (searching.value ? filtered.value : browsing.value))
const devices = computed(() =>
  visibleDevices(results.value, list.value.count, list.value.limits),
)
const paging = ref(false)
const failure = ref<'changed' | 'offline'>()
const groups = ref<HTMLElement>()
const pageLabel = ref<HTMLElement>()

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

async function jump(event: Event) {
  const picker = event.currentTarget as HTMLSelectElement
  const index = picker.selectedIndex - 1
  if (index < 0) return
  picker.selectedIndex = 0
  list.value.count = Math.max(list.value.count, index + 1)
  list.value.expanded[index] = true
  await nextTick()
  const toggle = groups.value?.querySelectorAll<HTMLButtonElement>('.toggle')[index]
  toggle?.focus({ preventScroll: true })
  toggle?.scrollIntoView({ block: 'start' })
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
    </div>
    <p v-if="!unlocked" role="status">Tabs are locked.</p>
    <p v-else-if="busy" role="status">Loading open tabs…</p>
    <div v-else-if="!ready || !preview" class="failure">
      <p role="status">Couldn’t load open tabs.</p>
      <button type="button" class="af-small" @click="start('auto')">Try again</button>
    </div>
    <template v-else>
      <div v-if="preview.groups.length" class="tools">
        <div class="search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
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
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="m6 6 12 12M6 18 18 6" />
            </svg>
          </button>
        </div>
        <label v-if="results.length > 2" class="jump">
          <select aria-label="Jump to device" :disabled="paging" @change="jump">
            <option disabled selected>Jump to device</option>
            <option v-for="(group, index) in results" :key="index" :value="index">
              {{ index + 1 }}. {{ group.name }} · {{ group.tabs.length }}
              {{ group.tabs.length === 1 ? 'tab' : 'tabs' }}
            </option>
          </select>
        </label>
      </div>
      <p role="status" class="feedback">{{ feedback }}</p>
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
              <span class="count">{{ device.total }} {{ device.total === 1 ? 'tab' : 'tabs' }}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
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
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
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
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M5 12h14M12 5v14" />
            </svg>
            Show more tabs
            <span class="remaining">{{ device.total - device.tabs.length }} left</span>
            <span class="sr-only"> on {{ device.name }}</span>
          </button>
        </div>
        <button
          v-if="devices.length < results.length"
          class="more"
          type="button"
          @click="expand()"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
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
      <p v-else-if="!preview.groups.length" role="status">
        No open tabs yet. Enable Open Tabs in Firefox Sync and sync your devices.
      </p>
    </template>
  </section>
</template>

<style scoped src="./overview-tabs.css"></style>
