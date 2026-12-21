<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { filterVisits, localDay, mergeVisits, readVisits } from '../../../src/client/history'
import { CollectionConflictError } from '../../../src/client/collections/errors'
import CollectionTools from '../CollectionTools.vue'
import ResultSummary from '../ResultSummary.vue'
import SkippedRecords from '../SkippedRecords.vue'
import CollectionSearch from '../CollectionSearch.vue'
import LocalSearchHeading from '../LocalSearchHeading.vue'
import EmptyResults from '../EmptyResults.vue'
import ResultCount from '../ResultCount.vue'
import ResultPagination, { useResultPages } from '../ResultPagination.vue'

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
      visits.value = mergeVisits(visits.value, pending)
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
      // so large collections don't rebuild the timeline on every response.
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
const expanded = ref(false)
const toggle = ref<HTMLButtonElement>()
function closeFilters(event: KeyboardEvent) {
  if (!expanded.value || event.isComposing || !toggle.value?.offsetWidth) return
  expanded.value = false
  toggle.value.focus()
}
const filterCount = computed(() => [day.value, site.value, unique.value].filter(Boolean).length)
function clear() {
  query.value = day.value = site.value = ''
  unique.value = false
  expanded.value = false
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
const { search, list, limit, resetPages, move, showMore, backToTop } = useResultPages(matches)
watch([query, day, site, unique], () => resetPages())
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const calendar = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' })
type HistoryPage = (typeof initial.visits)[number]['page']
function displayTitle({ title, url, site }: HistoryPage) {
  return title === url || title === url.replace(/^https?:\/\//, '') ? site : title
}
function addressSuffix({ url, site }: HistoryPage) {
  return url.slice(url.indexOf('://') + 3 + site.length)
}
const groups = computed(() => {
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const days = new Map<string, { label: string; heading: string; rows: typeof initial.visits }>()
  for (const visit of matches.value.slice(0, limit.value)) {
    const date = new Date(visit.micros / 1000)
    const key = localDay(date)
    let group = days.get(key)
    if (!group) {
      const label =
        key === localDay(today) ? 'Today' : key === localDay(yesterday) ? 'Yesterday' : ''
      group = { label, heading: calendar.format(date), rows: [] }
      days.set(key, group)
    }
    group.rows.push(visit)
  }
  return days
})
</script>

<template>
  <section ref="list" class="timeline collection" aria-labelledby="history-title">
    <LocalSearchHeading heading-id="history-title" title="History" />
    <CollectionTools>
      <div class="filters" role="search">
        <CollectionSearch
          ref="search"
          v-model="query"
          placeholder="Search"
          aria-label="Search history by title, site or URL"
          aria-describedby="history-title-privacy"
          @keydown.down="move($event, 1)"
          @keydown.esc="!$event.isComposing && search?.clear()"
        />
        <button
          ref="toggle"
          class="control toggle"
          :class="{ active: expanded || filterCount }"
          aria-controls="history-options"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
          @keydown.esc="closeFilters"
        >
          Filters
          <span v-if="filterCount" class="count">{{ filterCount }}</span>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div id="history-options" class="options" :class="{ expanded }" @keydown.esc="closeFilters">
          <label class="control date" :class="{ active: day }">
            <span>Date</span>
            <input v-model="day" type="date" aria-label="Filter by date" autocomplete="off" />
          </label>
          <label class="control unique" :class="{ active: unique }">
            <input v-model="unique" type="checkbox" />
            Hide repeats
          </label>
        </div>
      </div>
      <ResultSummary>
        <button
          v-if="site"
          class="chip"
          :aria-label="`Remove site filter: ${site}`"
          @click="selectSite('')"
        >
          <bdi>{{ site }}</bdi> ×
        </button>
        <ResultCount
          :count="matches.length"
          :unit="unique ? 'page' : 'visit'"
          :suffix="query.trim() || day || site ? 'matched' : ''"
        >
          {{ loading ? ' · Loading…' : failure ? ' · Partial results' : '' }}
        </ResultCount>
        <button v-if="filterCount" class="reset" @click="clear">Clear filters</button>
      </ResultSummary>
    </CollectionTools>
    <p v-if="failure" role="alert">
      <template v-if="failure === 'changed'">
        Sync changed while loading. <a href="/history">Reload history</a>
      </template>
      <template v-else>
        Couldn’t load the rest of your history. <button @click="more">Try again</button>
      </template>
    </p>
    <SkippedRecords v-if="skipped">
      {{ skipped.toLocaleString() }} history {{ skipped === 1 ? 'entry' : 'entries' }} couldn’t be
      displayed.
    </SkippedRecords>
    <EmptyResults
      class="underlined"
      v-if="!matches.length && !loading && !failure"
      :title="
        visits.length
          ? 'No matching visits'
          : skipped
            ? 'No visits to show'
            : 'No synced visits yet'
      "
      :detail="
        visits.length
          ? 'Try another title, site or URL.'
          : skipped
            ? undefined
            : 'Enable History in Firefox Sync and sync your devices.'
      "
      :clear="!!query"
      :filters="!!filterCount"
      @reset="clear"
    />
    <section v-for="[key, group] in groups" :key="key">
      <h2>
        <span v-if="group.label">{{ group.label }}</span>
        <time :datetime="key">{{ group.heading }}</time>
      </h2>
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
              <bdi>{{ displayTitle(visit.page) }}</bdi>
              <small dir="ltr">
                <span v-if="visit.page.url.startsWith('https:')" class="scheme">https://</span>
                <span v-else>http://</span><strong>{{ visit.page.site }}</strong
                ><span class="path">{{ addressSuffix(visit.page) }}</span>
              </small>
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
    <ResultPagination
      class="underlined"
      :count="matches.length"
      :limit="limit"
      @more="showMore"
      @top="backToTop"
    >
      Show older {{ unique ? 'pages' : 'visits' }}
    </ResultPagination>
  </section>
</template>

<style scoped>
.collection {
  max-width: 64rem;
  margin: auto;
  padding: clamp(1rem, 2vw, 1.75rem) clamp(1rem, 4vw, 3rem);
}
.collection ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
:where(.item-row) bdi,
:where(.item-row) small {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.tools label.control input:focus-visible {
  outline: none;
}
p,
time,
small {
  color: var(--muted);
  font-size: 0.85rem;
}
.filters,
.options,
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
  .timeline {
    --result-scroll-margin: 13rem;
  }
  .timeline:has(.expanded) {
    --result-scroll-margin: 17rem;
  }
  li,
  li a,
  li button,
  [role='alert'] > * {
    scroll-margin-top: var(--result-scroll-margin);
  }
}
.filters,
.options {
  flex-wrap: wrap;
  align-items: stretch;
}
.toggle {
  display: none;
}
.count {
  background: var(--accent);
  color: var(--paper);
  border-radius: 50%;
  width: 1.25rem;
  line-height: 1.25rem;
}
.tools label.control {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  white-space: nowrap;
  min-height: 44px;
}
.date {
  min-width: 0;
  flex: 0 1 auto;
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
.toggle svg,
li .chip svg {
  width: 1.15rem;
  fill: none;
  stroke: currentColor;
  stroke-linejoin: round;
  stroke-linecap: round;
  stroke-width: 1.8;
}
.toggle[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
.toggle:hover {
  text-decoration: none;
}
.summary [role='status'] {
  color: var(--ink);
  font-weight: 600;
}
.timeline .summary {
  min-height: 44px;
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
.reset,
[role='alert'] > * {
  border-radius: 0.6rem;
}
[role='alert'] > * {
  display: inline-flex;
  align-items: center;
  padding-inline: 0.55rem;
  min-height: 44px;
}
:is(.reset, [role='alert'] > *):is(:hover, :focus-visible) {
  background: var(--soft);
}
.timeline :is(.chip, .reset, [role='alert'] > *):active {
  background: var(--line);
}
.summary .chip {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
h2 {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.2rem 0.5rem;
  font-size: 0.94rem;
  margin: 1rem 0 0.35rem;
  line-height: 1.35;
}
h2 span {
  color: var(--accent);
}
h2 time:only-child {
  color: inherit;
  font-size: inherit;
}
h2 time {
  font-weight: 600;
}
li time {
  flex: none;
  font-variant-numeric: tabular-nums;
  width: 5rem;
  white-space: nowrap;
}
li a {
  display: flex;
  align-items: center;
  gap: inherit;
  padding: 0.45rem 0.5rem;
  line-height: 1.4;
}
li a,
li a > span {
  flex: 1;
  min-width: 0;
}
small strong {
  color: var(--ink);
  font-weight: 500;
}
li a:not(:focus-visible) .scheme {
  position: absolute;
  clip-path: inset(50%);
}
li a:not(:focus-visible) small {
  display: flex;
}
small strong,
.path {
  overflow: hidden;
  text-overflow: ellipsis;
}
small strong {
  flex: none;
  max-width: 100%;
}
.path {
  max-width: 22ch;
}
li a:focus-visible :is(bdi, small) {
  white-space: normal;
  overflow-wrap: anywhere;
}
.summary bdi,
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
  .filters,
  .options {
    gap: 0.5rem;
  }
  .filters {
    row-gap: 0;
  }
  .filters .search {
    flex-basis: 0;
    min-width: 0;
  }
  .toggle {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    min-width: 6.8rem;
  }
  .filters .toggle[aria-expanded='true'] {
    position: relative;
    border-bottom-color: var(--soft);
    border-radius: 0.65rem 0.65rem 0 0;
    outline-offset: -4px;
  }
  .filters .toggle:active {
    background: var(--line);
  }
  .options {
    flex-basis: 100%;
    margin-top: -1px;
    padding: 0.75rem 0.5rem 0.5rem;
    background: var(--soft);
    border: 1px solid var(--accent);
    border-radius: 0.75rem 0 0.75rem 0.75rem;
  }
  .options .control {
    flex-grow: 1;
  }
  .tools .date {
    padding-block: 0;
  }
  .tools .date input,
  .tools .unique {
    min-height: 48px;
  }
  .options:not(.expanded) {
    display: none;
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
  .collection {
    padding-top: 0.5rem;
  }
  .timeline .tools {
    padding-block: 0.25rem;
  }
  .timeline .summary {
    margin-top: 0.25rem;
  }
  li a {
    gap: 0.5rem;
    padding: 0.55rem 0.25rem;
  }
  li time {
    width: 4.5rem;
    font-size: 0.75rem;
    align-self: flex-start;
    padding-top: 0.15rem;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .toggle svg {
    transition: transform var(--motion-settle) var(--motion-ease);
  }
  .chip,
  .reset,
  [role='alert'] > *,
  .tools .unique input[type='checkbox'] {
    transition:
      background-color var(--motion-fast) var(--motion-ease),
      border-color var(--motion-fast) var(--motion-ease);
  }
  .count,
  .reset,
  .summary .chip {
    animation: enter var(--motion-settle) var(--motion-ease);
  }
  @media (max-width: 980px) {
    .expanded > label {
      animation: enter var(--motion-settle) var(--motion-ease);
    }
  }
  @keyframes enter {
    from {
      opacity: 0;
      translate: 0 -2px;
    }
  }
}
@media (max-width: 420px) {
  .options {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    padding-inline: 0.25rem;
    gap: 0.25rem;
  }
  .date span {
    display: none;
  }
  .filters .toggle {
    padding-inline: 0.35rem;
    gap: 0.2rem;
    min-width: 6.25rem;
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
