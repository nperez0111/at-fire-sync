<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { SyncedTab } from '../../../src/client/device-tabs'
import CollectionSearch from '../CollectionSearch.vue'
import ShareUrl from '../ShareUrl.vue'
import LibraryIcon from '../library/Icon.vue'
import Timestamp from '../settings/Timestamp.vue'

const props = defineProps<{
  name: string
  tabs: SyncedTab[]
  searching: boolean
  hiddenCount: number
}>()
const multipleWindows = computed(() => new Set(props.tabs.map((tab) => tab.window)).size > 1)
const query = ref('')
const search = ref<InstanceType<typeof CollectionSearch>>()
const expanded = ref(props.searching)
const toggle = ref<HTMLButtonElement>()
const shareDialog = ref<HTMLDialogElement>()
const shareUrl = ref('')
async function share(tab: SyncedTab) {
  shareUrl.value = tab.href
  await nextTick()
  shareDialog.value?.showModal()
}
function collapse() {
  expanded.value = false
  toggle.value?.focus()
}
const visible = computed(() => {
  const terms = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  return terms.length
    ? props.tabs.filter((tab) => terms.every((term) => tab.search.includes(term)))
    : props.tabs
})
const pageSize = 10
const start = ref(0)
const list = ref<HTMLUListElement>()
const rows = computed(() => visible.value.slice(start.value, start.value + pageSize))
watch([visible, expanded], () => {
  start.value = 0
})

async function focusTab(index: number) {
  if (index < 0) {
    if (search.value) search.value.focus()
    else toggle.value?.focus()
    return
  }
  if (index >= visible.value.length) return
  start.value = Math.floor(index / pageSize) * pageSize
  await nextTick()
  list.value?.querySelectorAll('a')[index - start.value]?.focus()
}

function navigate(event: KeyboardEvent, index: number) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  void focusTab(index)
}
const count = computed(
  () =>
    `${props.tabs.length} ${props.searching ? 'matching' : 'open'} ${props.tabs.length === 1 ? 'tab' : 'tabs'}`,
)
</script>
<template>
  <button
    v-if="tabs.length || hiddenCount"
    ref="toggle"
    type="button"
    class="tab-count"
    :aria-label="`${count} on ${name}`"
    :aria-expanded="expanded"
    @click="expanded = !expanded"
  >
    {{ count }}
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path d="m3 6 5 5 5-5" />
    </svg>
  </button>
  <span v-else class="tab-count">{{ count }}</span>
  <div v-if="expanded" class="tabs" @keydown.esc="collapse">
    <CollectionSearch
      v-if="tabs.length && !searching"
      ref="search"
      v-model="query"
      placeholder="Search tabs"
      :aria-label="`Search tabs on ${name}`"
      aria-describedby="devices-title-privacy"
      :clear-label="`Clear tab search on ${name}`"
      @keydown.down="navigate($event, 0)"
      @keydown.esc.prevent.stop="!$event.isComposing && (query ? search?.clear() : collapse())"
    />
    <p v-if="visible.length > pageSize" role="status" class="range">
      Tabs {{ start + 1 }}–{{ start + rows.length }} of {{ visible.length }}
    </p>
    <p v-else-if="query.trim()" role="status">
      {{ visible.length ? `${visible.length} of ${tabs.length} shown` : 'No matching tabs.' }}
    </p>
    <p v-if="hiddenCount">
      {{ hiddenCount }} unavailable or unsupported {{ hiddenCount === 1 ? 'tab' : 'tabs' }} hidden.
    </p>
    <p v-if="!tabs.length">No web tabs to show.</p>
    <ul v-else-if="visible.length" ref="list" class="item-row-group item-row-divided">
      <li v-for="(tab, index) in rows" :key="tab.key">
        <a
          class="item-row"
          :href="tab.href"
          target="_blank"
          rel="noopener noreferrer"
          @keydown.up="navigate($event, start + index - 1)"
          @keydown.down="navigate($event, start + index + 1)"
        >
          <bdi>{{ tab.title }}</bdi>
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M3 13 13 3M4 3h9v9" />
          </svg>
          <span class="meta">
            <strong v-if="tab.pinned">Pinned</strong>
            <span v-if="multipleWindows && tab.window">Window {{ tab.window }}</span>
            <bdi v-if="tab.group" class="group">{{ tab.group }}</bdi>
            <bdi>{{ tab.site }}</bdi>
            <span v-if="tab.lastUsed" class="time"
              >Last used <Timestamp :seconds="tab.lastUsed"
            /></span>
          </span>
        </a>
        <button
          type="button"
          class="share"
          :aria-label="`Share tab: ${tab.title}`"
          aria-haspopup="dialog"
          title="Share tab"
          @click="share(tab)"
        >
          <LibraryIcon name="share" />
        </button>
      </li>
    </ul>
    <div
      v-if="visible.length > pageSize"
      class="pages"
      role="group"
      :aria-label="`Tabs on ${name}`"
    >
      <button type="button" :disabled="!start" @click="focusTab(start - pageSize)">
        Previous tabs
      </button>
      <button
        type="button"
        :disabled="start + pageSize >= visible.length"
        @click="focusTab(start + pageSize)"
      >
        Next tabs
      </button>
    </div>
    <button v-if="visible.length > 8" class="collapse" type="button" @click="collapse">
      Collapse tabs
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <path d="m3 10 5-5 5 5" />
      </svg>
    </button>
  </div>
  <dialog v-if="expanded" ref="shareDialog" aria-label="Share tab" @close="shareUrl = ''">
    <ShareUrl v-if="shareUrl" title="Share tab" :url="shareUrl" @close="shareDialog?.close()" />
  </dialog>
</template>

<style scoped>
.tabs {
  z-index: 1;
  grid-column: 1/-1;
  min-width: 0;
  border-top: 1px solid var(--line);
  padding-top: 0.85rem;
  font-size: 0.86rem;
  color: var(--muted);
}
.tab-count {
  grid-column: 3;
  grid-row: 1;
  justify-self: start;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font: inherit;
  font-size: 0.86rem;
}
span.tab-count {
  color: var(--muted);
}
button.tab-count {
  padding-inline: 0.5rem;
  min-height: 44px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  border: 1px solid var(--line);
}
button.tab-count:is(:hover, :focus-visible, [aria-expanded='true']) {
  background: var(--soft);
  border-color: var(--accent);
}
/* Stretch the native toggle across the card, behind the menu and tab list. */
button.tab-count::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 1rem;
}
button {
  background: transparent;
  border: none;
  border-radius: 0.55rem;
  color: var(--accent);
  font-weight: 600;
  cursor: pointer;
  padding: 0.5rem;
  min-height: 44px;
}
.collapse {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0.25rem auto 0;
  padding-inline: 0.85rem;
  border: 1px solid var(--line);
  font: inherit;
  font-weight: 600;
}
.pages {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  border-top: 1px solid var(--line);
}
.pages button {
  font-size: inherit;
}
.pages button:disabled {
  cursor: default;
  color: var(--muted);
}
.pages button:enabled:hover {
  background: var(--soft);
}
.range {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 0 0.65rem 0.4rem;
}
.collapse:hover,
.collapse:focus-visible {
  border-color: var(--accent);
}
.collapse:hover {
  background: var(--soft);
}
button svg {
  margin: 0;
  width: 1rem;
}
button[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
@media (prefers-reduced-motion: no-preference) {
  .tab-count svg {
    transition: transform 180ms ease-out;
  }
  .tabs {
    animation: reveal-tabs 160ms ease-out;
  }
  @keyframes reveal-tabs {
    from {
      opacity: 0.6;
      transform: translateY(-3px);
    }
  }
}
@container (max-width: 34rem) {
  .tab-count {
    grid-column: 2 / -1;
    grid-row: 2;
  }
  button.tab-count {
    margin-block-start: 0.4rem;
  }
}
.search {
  margin-bottom: 0.75rem;
}
li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 44px;
  align-items: center;
}
.share {
  display: grid;
  place-items: center;
}
.share svg {
  width: 1.15rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.share:hover {
  background: var(--soft);
}
dialog {
  width: min(92%, 460px);
  max-height: calc(100dvh - 32px);
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: clamp(18px, 4vw, 28px);
  background: var(--paper);
  color: var(--ink);
}
dialog::backdrop {
  background: light-dark(#0d133869, #05081a9e);
}
.meta {
  display: flex;
  grid-column: 1 / -1;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.2rem 0.65rem;
  font: 400 0.82rem/1.45 var(--sans);
  color: var(--muted);
}
ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
a {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.25rem 0.6rem;
  padding: 0.65rem;
  font-size: 0.98rem;
  font-weight: 600;
}
a svg {
  width: 1rem;
  height: 1rem;
  flex: none;
  stroke: var(--accent);
  stroke-width: 1.6;
  fill: none;
  margin-top: 0.25rem;
}
.group,
strong {
  font-weight: 600;
  border-radius: 0.35rem;
  background: var(--soft);
  color: var(--accent);
  padding: 0.05rem 0.4rem;
}
@container (min-width:34rem) {
  .time {
    margin-left: auto;
  }
}
</style>
