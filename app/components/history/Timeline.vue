<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { filterVisits, localDay, readVisits } from '../../../src/client/history'
import { CollectionConflictError } from '../../../src/client/collections/errors'
import LocalSearchHeading from '../LocalSearchHeading.vue'

type Page = { records: { id: string; value: unknown }[]; next?: string }
const props = defineProps<{
  first: Page
  page: (cursor: string) => Promise<Page>
  signal: AbortSignal
}>()
const initial = readVisits(props.first.records)
const visits = shallowRef(initial.visits.sort((a, b) => b.micros - a.micros))
const skipped = ref(initial.skipped)
let cursor = props.first.next
const loading = ref(!!cursor)
const failure = ref<'changed' | 'offline'>()

async function more() {
  loading.value = true
  failure.value = undefined
  const pending: typeof initial.visits = []
  function publish() {
    if (pending.length && !props.signal.aborted) {
      visits.value = visits.value.concat(pending).sort((a, b) => b.micros - a.micros)
      pending.length = 0
    }
  }
  try {
    while (cursor && !props.signal.aborted) {
      const result = await props.page(cursor)
      props.signal.throwIfAborted()
      const batch = readVisits(result.records)
      for (const visit of batch.visits) pending.push(visit)
      skipped.value += batch.skipped
      cursor = result.next
      // Sync pages are ordered by modification, not visit time. Batch updates
      // so large collections don't re-sort the timeline on every response.
      if (pending.length >= Math.max(100, visits.value.length / 5)) publish()
    }
  } catch (error) {
    if (!props.signal.aborted)
      failure.value = error instanceof CollectionConflictError ? 'changed' : 'offline'
  } finally {
    publish()
    loading.value = false
  }
}
onMounted(() => {
  if (cursor) void more()
})

const query = ref('')
const day = ref('')
const site = ref('')
const unique = ref(false)
const search = ref<HTMLInputElement>()
const limit = ref(100)
function backToTop() {
  window.scrollTo({ top: 0, behavior: 'instant' })
  search.value?.focus({ preventScroll: true })
}
function move(event: KeyboardEvent, step: number) {
  if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
  const rows = search.value?.closest('.timeline')?.querySelectorAll<HTMLAnchorElement>('li a')
  if (!rows?.length) return
  const index = Array.from(rows).findIndex((row) => row === event.target)
  const next = index + step
  event.preventDefault()
  if (next < 0) search.value?.focus()
  else if (next === limit.value && next < matches.value.length) void showOlder()
  else rows[next]?.focus()
}
function clearSearch() {
  query.value = ''
  search.value?.focus()
}
async function showOlder() {
  const first = limit.value
  limit.value += 100
  await nextTick()
  search.value?.closest('.timeline')?.querySelectorAll<HTMLAnchorElement>('li a')[first]?.focus()
}
watch([query, day, site, unique], () => {
  limit.value = 100
  const timeline = search.value?.closest('.timeline')
  if (timeline && timeline.getBoundingClientRect().top < 0)
    timeline.scrollIntoView({ block: 'start' })
})
const filters = computed(() => day.value || site.value || unique.value)
function clear() {
  query.value = day.value = site.value = ''
  unique.value = false
  search.value?.focus()
}
function selectSite(host: string) {
  site.value = host
  search.value?.focus()
}
const matches = computed(() => {
  const results = filterVisits(visits.value, query.value, site.value, day.value)
  if (!unique.value) return results
  const seen = new Set<string>()
  return results.filter(({ page }) => {
    if (seen.has(page.url)) return false
    seen.add(page.url)
    return true
  })
})
const unit = computed(() => {
  if (unique.value) return matches.value.length === 1 ? 'page' : 'pages'
  return matches.value.length === 1 ? 'visit' : 'visits'
})
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const calendar = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' })
const groups = computed(() => {
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const days = new Map<string, { heading: string; rows: typeof initial.visits }>()
  for (const visit of matches.value.slice(0, limit.value)) {
    const date = new Date(visit.micros / 1000)
    const key = localDay(date)
    let group = days.get(key)
    if (!group) {
      const label =
        key === localDay(today) ? 'Today' : key === localDay(yesterday) ? 'Yesterday' : ''
      group = { heading: (label ? `${label} · ` : '') + calendar.format(date), rows: [] }
      days.set(key, group)
    }
    group.rows.push(visit)
  }
  return days
})
</script>

<template>
  <section class="timeline" aria-labelledby="history-title">
    <LocalSearchHeading heading-id="history-title" title="History" />
    <div class="tools">
      <div class="filters" role="search">
        <div class="search">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="10" cy="10" r="7" />
            <path d="m15 15 6 6" />
          </svg>
          <input
            ref="search"
            v-model="query"
            type="search"
            placeholder="Search titles or URLs"
            aria-label="Search history by title, site or URL"
            aria-describedby="history-title-privacy"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            @keydown.down="move($event, 1)"
            @keydown.esc="!$event.isComposing && clearSearch()"
          />
          <button v-if="query" class="erase" aria-label="Clear search" @click="clearSearch">
            ×
          </button>
        </div>
        <label class="control date" :class="{ active: day }">
          <input v-model="day" type="date" aria-label="Filter by date" autocomplete="off" />
        </label>
        <label class="control unique" :class="{ active: unique }">
          <input v-model="unique" type="checkbox" />
          Hide repeats
        </label>
      </div>
      <div class="summary">
        <button
          v-if="site"
          class="chip"
          :aria-label="`Remove site filter: ${site}`"
          @click="selectSite('')"
        >
          <bdi>{{ site }}</bdi> ×
        </button>
        <span role="status">
          {{ matches.length.toLocaleString() }} {{ unit }}
          {{ query.trim() || day || site ? 'matched' : '' }}
          {{ loading ? '· Loading…' : failure ? '· Partial results' : '' }}
        </span>
        <button v-if="filters" @click="clear">Clear filters</button>
      </div>
    </div>
    <p v-if="failure" role="alert">
      <template v-if="failure === 'changed'">
        Sync changed while loading. <a href="/history">Reload history</a>
      </template>
      <template v-else>
        Couldn’t load the rest of your history. <button @click="more">Try again</button>
      </template>
    </p>
    <p v-if="skipped" class="skipped">
      {{ skipped.toLocaleString() }} history {{ skipped === 1 ? 'entry' : 'entries' }} couldn’t be
      displayed.
    </p>
    <div v-if="!matches.length && !loading && !failure" class="empty">
      <h2>
        {{
          visits.length
            ? 'No matching visits'
            : skipped
              ? 'No visits to show'
              : 'No synced visits yet'
        }}
      </h2>
      <p v-if="visits.length || !skipped">
        {{
          visits.length
            ? 'Try another title, site or URL.'
            : 'Enable History in Firefox Sync and sync your devices.'
        }}
      </p>
      <button v-if="query || filters" @click="clear">
        {{ filters ? 'Clear filters' : 'Clear search' }}
      </button>
    </div>
    <section v-for="[key, group] in groups" :key="key">
      <h2>{{ group.heading }}</h2>
      <ul class="item-row-group item-row-divided">
        <li v-for="visit in group.rows" :key="visit.key">
          <a
            class="item-row"
            :href="visit.page.url"
            target="_blank"
            rel="noopener noreferrer"
            :title="visit.page.url"
            @keydown.down="move($event, 1)"
            @keydown.up="move($event, -1)"
            @keydown.esc="search?.focus()"
          >
            <time :datetime="new Date(visit.micros / 1000).toISOString()">
              {{ clock.format(visit.micros / 1000) }}
            </time>
            <span>
              <bdi>{{ visit.page.title }}</bdi>
              <small dir="ltr">{{ visit.page.url }}</small>
            </span>
          </a>
          <button
            v-if="!site"
            class="chip"
            :aria-label="`Show only ${visit.page.site}`"
            :title="`Show only ${visit.page.site}`"
            @click="selectSite(visit.page.site)"
          >
            <span class="host">{{ visit.page.site }}</span>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M3 5h18l-7 8v5l-4 2v-7Z" />
            </svg>
          </button>
        </li>
      </ul>
    </section>
    <div v-if="matches.length > 12" class="pagination">
      <button v-if="matches.length > limit" class="more" @click="showOlder">
        Show older {{ unique ? 'pages' : 'visits' }}
      </button>
      <button class="top" @click="backToTop">Back to top</button>
    </div>
  </section>
</template>

<style scoped src="../collection-search.css"></style>
<style scoped>
.timeline {
  max-width: 64rem;
  margin: auto;
  padding: clamp(1rem, 2vw, 1.75rem) clamp(1rem, 4vw, 3rem);
}
p,
time,
small {
  color: var(--muted);
  font-size: 0.85rem;
}
.filters,
li {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}
@media (min-height: 600px) and (min-width: 371px) {
  .tools {
    position: sticky;
    top: 0;
    z-index: 1;
  }
  li,
  li a,
  li button,
  .pagination button,
  [role='alert'] > * {
    scroll-margin-top: 13rem;
  }
}
.filters {
  flex-wrap: wrap;
  align-items: stretch;
}
.tools label.control {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  white-space: nowrap;
  min-height: 48px;
}
.date {
  min-width: 0;
  flex: 0 1 auto;
}
@media (min-width: 421px) {
  .date::before {
    content: 'Date';
  }
}
.tools .date input {
  min-width: 0;
  max-width: 100%;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  padding: 0;
  cursor: pointer;
  height: 2rem;
  text-align: center;
}
.tools .unique input[type='checkbox'] {
  appearance: none;
  display: grid;
  place-items: center;
  flex: none;
  margin: 0;
  width: 1.15rem;
  height: 1.15rem;
  border: 2px solid var(--border);
  border-radius: 0.32rem;
  background: var(--field);
  cursor: pointer;
}
.tools .unique input[type='checkbox']:checked {
  background: var(--accent);
  border-color: var(--accent);
}
.unique input:checked::before {
  content: '';
  width: 0.28rem;
  height: 0.55rem;
  border: solid var(--paper);
  border-width: 0 2px 2px 0;
  transform: translateY(-1px) rotate(45deg);
}
@media (forced-colors: active) {
  .tools .unique input[type='checkbox'] {
    appearance: auto;
  }
  .unique input:checked::before {
    content: none;
  }
}
li .chip svg {
  width: 1.15rem;
  fill: none;
  stroke: currentColor;
  stroke-linejoin: round;
  stroke-linecap: round;
  stroke-width: 1.8;
}
.timeline .summary {
  gap: 0.15rem 0.5rem;
  line-height: 1.4;
}
button {
  cursor: pointer;
  color: var(--accent);
  background: transparent;
  border: 0;
  font: 600 0.85rem var(--sans);
  padding: 0.55rem;
}
.chip {
  background: var(--soft);
  border-radius: 2rem;
  padding: 0.5rem 0.85rem;
}
button:hover {
  text-decoration: underline;
}
.summary button {
  padding: 0.35rem 0.5rem;
  min-height: 44px;
}
.summary .chip {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
h2 {
  font-size: 1rem;
  margin: 0.65rem 0 0.25rem;
  line-height: 1.35;
}
ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
time {
  flex: none;
  font-variant-numeric: tabular-nums;
  width: 5rem;
}
li a {
  display: flex;
  align-items: center;
  gap: inherit;
  padding: 0.45rem 0.5rem;
  line-height: 1.4;
}
li a,
li a span {
  flex: 1;
  min-width: 0;
}
bdi,
small,
.chip {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
bdi {
  font-weight: 600;
}
.chip {
  max-width: 100%;
  font-size: 0.78rem;
}
li .chip {
  max-width: 28%;
  min-height: 44px;
}
li .chip svg {
  display: none;
}
@media (max-width: 980px) {
  .filters {
    gap: 0.75rem 0.5rem;
    justify-content: space-between;
  }
  .search {
    flex-basis: 100%;
    min-width: 0;
  }
  .date {
    flex-grow: 1;
  }
  li {
    gap: 0.25rem;
  }
  li a {
    font-size: 0.94rem;
  }
  small {
    font-size: 0.78rem;
  }
  li .chip {
    flex: none;
    width: 44px;
    height: 44px;
    padding: 0;
    background: transparent;
    display: grid;
    place-items: center;
  }
  li .chip:is(:hover, :focus-visible) {
    background: var(--soft);
  }
  li .chip svg {
    display: block;
  }
  .host {
    display: none;
  }
}
@media (max-width: 600px) {
  li a {
    display: block;
    padding-inline: 0.25rem;
  }
  time {
    display: block;
    width: auto;
    font-size: 0.75rem;
    margin-bottom: 0.1rem;
  }
  li a bdi,
  li a small {
    display: -webkit-box;
    white-space: normal;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  li a:focus-visible :is(bdi, small) {
    -webkit-line-clamp: unset;
  }
}
@media (max-width: 420px) {
  .filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .search {
    grid-column: 1 / -1;
  }
  .tools label.control {
    gap: 0.3rem;
    padding-inline: 0.4rem;
    font-size: 0.8rem;
  }
  .tools .date input {
    font-size: 0.92rem;
  }
}
</style>
