<script setup lang="ts">
import LibraryZenEntries from './ZenEntries.vue'
import LibraryZenMark from './ZenMark.vue'
import LibraryZenProgress from './ZenProgress.vue'
import LibraryZenSetup from './ZenSetup.vue'
import { computed, ref, watchPostEffect } from 'vue'
import type { ZenNode } from '../../../src/client/zen'
const { state, actions, query, openBookmarks } = useLibrary()
const rail = ref<HTMLElement>()
const current = computed(
  () =>
    state.value.zen?.spaces.find((space) => space.id === state.value.zenId) ??
    state.value.zen?.spaces[0],
)
const spaceName = computed(() => current.value?.label || 'Untitled space')
function tabCount(rows: ZenNode[]): number {
  return rows.reduce((total, row) => total + (row.kind === 'folder' ? tabCount(row.entries) : 1), 0)
}
const totals = computed(
  () => new Map(state.value.zen?.spaces.map((space) => [space.id, tabCount(space.entries)])),
)
function tabLabel(id: string) {
  const count = totals.value.get(id) ?? 0
  return `${count} ${count === 1 ? 'tab' : 'tabs'}`
}
const incomplete = computed(() => {
  const { zen, stale } = state.value
  if (stale || zen?.unreadable) return true
  // An ordered child list can arrive before the tabs it references.
  if (!zen || !current.value || current.value.entries.length) return false
  const record = zen.records.get(current.value.id) as { data?: { children?: unknown } } | undefined
  const children = record?.data?.children
  return Array.isArray(children) && children.some((id) => !zen.records.has(id))
})
const writable = computed(() =>
  state.value.zen?.destinations.some((d) => d.id === current.value?.id),
)
watchPostEffect(() => {
  if (!current.value || !rail.value) return
  const selected = rail.value.querySelector<HTMLElement>('[aria-pressed=true]')
  if (selected)
    rail.value.scrollLeft =
      selected.offsetLeft - rail.value.clientWidth / 2 + selected.offsetWidth / 2
})
function filter(rows: ZenNode[]): ZenNode[] {
  if (!query.value) return rows
  return rows.flatMap((row) => {
    if (`${row.label} ${row.url}`.toLowerCase().includes(query.value)) return [row]
    const entries = filter(row.entries)
    return entries.length ? [{ ...row, entries }] : []
  })
}
const previewSize = 8
const sections = computed(() => {
  // Group workspace entries only. Zen controls the order within each folder.
  const groups: Record<string, ZenNode[]> = { Essentials: [], Pinned: [], Tabs: [] }
  for (const row of current.value?.entries ?? [])
    groups[row.essential ? 'Essentials' : row.pinned ? 'Pinned' : 'Tabs'].push(row)
  return Object.entries(groups)
    .map(([name, rows]) => {
      const visible = filter(rows)
      const more = query.value ? [] : visible.slice(previewSize)
      return {
        name,
        count: tabCount(visible),
        rows: more.length ? visible.slice(0, previewSize) : visible,
        more,
        unit: more.some((row) => row.kind === 'folder') ? 'item' : 'tab',
      }
    })
    .filter((group) => group.rows.length)
})
const shown = computed(() => sections.value.reduce((sum, group) => sum + group.count, 0))
</script>
<template>
  <LibraryEmptyState v-if="state.zenError">
    <h3>{{ state.zenError }}</h3>
    <button :disabled="state.busy" @click="actions.reload()">Try again</button>
  </LibraryEmptyState>
  <div v-else-if="!state.zen" id="zen">
    <div class="zen-rail">
      <h3>Spaces</h3>
      <div v-for="n in 2" :key="n" class="zen-placeholder" aria-hidden="true" />
    </div>
    <div class="zen-panel">
      <LibraryZenProgress />
      <div v-for="n in 5" :key="n" class="zen-placeholder" aria-hidden="true" />
    </div>
  </div>
  <template v-else>
    <p v-if="incomplete" role="status">
      Some Zen records couldn’t be read. Refresh before editing tabs.
    </p>
    <LibraryEmptyState v-if="!current && !incomplete" class="zen-empty" illustration="zen">
      <template v-if="state.demo">
        <h3>No sample spaces</h3>
        <p>Reload the demo to restore the sample spaces.</p>
      </template>
      <template v-else>
        <LibraryZenSetup :missing="state.zen.missing" />
        <button :disabled="state.busy" @click="actions.reload()">Try again</button>
      </template>
    </LibraryEmptyState>
    <div v-else-if="current" id="zen">
      <div ref="rail" class="zen-rail" role="group" aria-label="Zen spaces">
        <h3>Spaces</h3>
        <button
          v-for="space in state.zen.spaces"
          :key="space.id"
          class="item-row"
          :aria-pressed="space === current"
          :title="space.label || 'Untitled space'"
          :aria-description="tabLabel(space.id)"
          @click="actions.selectSpace(space.id)"
        >
          <LibraryZenMark :icon="space.icon" fallback="◉" /><span class="space-label" dir="auto">{{
            space.label || 'Untitled space'
          }}</span>
          <span class="zen-count" aria-hidden="true">{{ totals.get(space.id) }}</span>
        </button>
      </div>
      <div class="zen-panel">
        <div role="status" aria-atomic="true" class="zen-context">
          <h2 :title="spaceName">
            <template v-if="query">Filtering tabs in </template>
            <bdi id="space-name">{{ spaceName }}</bdi>
          </h2>
          <span>{{ query ? `${shown} of ` : '' }}{{ tabLabel(current.id) }}</span>
        </div>
        <details
          v-for="section in sections"
          :key="`${current.id}:${section.name}:${query}`"
          class="zen-section"
          open
        >
          <summary>
            <h3>{{ section.name }}</h3>
            <span class="zen-count">{{ section.count }}</span>
          </summary>
          <div class="item-row-group">
            <LibraryZenEntries :rows="section.rows" :parent="current.id" />
            <details v-if="section.more.length" class="zen-more">
              <summary>
                {{ section.more.length }} more {{ section.unit
                }}{{ section.more.length === 1 ? '' : 's' }}
              </summary>
              <div class="item-row-group">
                <LibraryZenEntries :rows="section.more" :parent="current.id" />
              </div>
            </details>
          </div>
        </details>
        <LibraryEmptyState
          v-if="!sections.length && !incomplete"
          class="zen-empty"
          illustration="zen"
        >
          <template v-if="query">
            <h3 aria-live="polite">No matching tabs in <bdi>{{ spaceName }}</bdi></h3>
            <p>Try another title or URL. Switching spaces clears the filter.</p>
            <button type="button" @click="actions.clearSearch('empty')">Clear filter</button>
          </template>
          <template v-else>
            <h3>No tabs in <bdi>{{ spaceName }}</bdi> yet</h3>
            <template v-if="writable">
              <p>
                Choose “Send to Zen…” from a {{ state.demo ? 'sample' : 'Firefox' }} bookmark’s
                menu, then select <bdi>{{ spaceName }}</bdi> and choose “Pin tab”.
              </p>
              <button v-if="state.demo" type="button" @click="actions.go()">Open bookmarks</button>
              <a
                v-else
                class="pill primary"
                href="/bookmarks"
                @click.left.exact.prevent="openBookmarks"
                >Open bookmarks</a
              >
            </template>
            <p v-else-if="state.demo">Reload the demo to restore the sample tabs.</p>
            <p v-else>Open a tab in this space in Zen, then choose Sync Now and refresh here.</p>
          </template>
        </LibraryEmptyState>
      </div>
    </div>
  </template>
</template>
<style scoped>
#library #zen:not([hidden]) {
  display: grid;
  margin-top: 10px;
  grid-template-columns: clamp(156px, 22%, 224px) minmax(0, 1fr);
  gap: 8px;
  padding: 8px;
  background: linear-gradient(145deg, light-dark(#dad9f7, #403755), light-dark(#c6e7ea, #22404a));
  border: 1px solid var(--line);
  border-radius: 22px;
  font: 500 15px/1.45 var(--sans);
}
#library .zen-panel,
#library .zen-rail {
  min-width: 0;
  overflow-wrap: anywhere;
}
#library .zen-rail {
  padding: 4px;
  position: relative;
  overflow: auto;
  scrollbar-width: thin;
}
#library .zen-placeholder {
  display: flex;
  align-items: center;
  gap: 14px;
  height: 54px;
  padding-inline: 10px;
  color: var(--muted);
  opacity: 0.16;
}
#library .zen-placeholder::before,
#library .zen-placeholder::after {
  content: '';
  border-radius: 8px;
  background: currentColor;
}
#library .zen-placeholder::before {
  flex: 0 0 24px;
  height: 24px;
}
#library .zen-placeholder::after {
  width: min(60%, 240px);
  height: 10px;
}
#library .zen-placeholder:nth-child(odd)::after {
  width: min(42%, 160px);
}
#library .zen-rail .zen-placeholder {
  flex: 0 0 112px;
  height: 46px;
}
@media (prefers-reduced-motion: no-preference) {
  #library #zen .zen-rail button,
  #library #zen .zen-rail .zen-count,
  #library #zen :deep(summary) {
    transition:
      background-color 160ms var(--motion-ease),
      box-shadow 160ms var(--motion-ease),
      color 160ms var(--motion-ease);
  }
  #library #zen :deep(summary::after) {
    transition:
      transform 180ms var(--motion-ease),
      border-color 140ms var(--motion-ease);
  }
  #library .zen-rail .zen-icon {
    transition: transform 150ms var(--motion-ease);
  }
  #library .zen-rail button[aria-pressed='true'] .zen-icon {
    transform: scale(1.08);
  }
  #library #zen .zen-rail button:active .zen-icon {
    transform: scale(0.9);
  }
}
#library #zen :deep(small),
#library .space-label {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
#library .zen-panel {
  border-radius: 15px;
  padding: 8px;
  background: color-mix(in srgb, var(--paper) 82%, transparent);
}
#library .zen-context {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--paper);
  color: var(--muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
#library.workspace-library .zen-context {
  position: sticky;
  top: var(--library-toolbar-height);
  z-index: 1;
}
#library .zen-context h2 {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink);
  font: 650 16px/1.4 var(--sans);
}
#library .zen-context > span {
  flex: none;
}
#library #zen :deep(:is(summary, .zen-row a, .zen-row button)) {
  scroll-margin-top: calc(var(--library-toolbar-height, 82px) + 52px);
}
#library .zen-count {
  flex: none;
  margin-inline-start: auto;
  min-width: 22px;
  padding: 2px 6px;
  border-radius: 12px;
  background: color-mix(in srgb, currentColor 8%, transparent);
  text-align: center;
  font: 600 12px/1.4 var(--sans);
  font-variant-numeric: tabular-nums;
}
#library #zen .zen-section > summary::after {
  margin-inline-start: 0;
}
#library #zen .zen-empty button {
  border: 1px solid var(--line);
  background: var(--paper);
  color: var(--accent);
  padding-inline: 14px;
}
#library #zen .zen-section > summary h3,
#library #zen .zen-rail > h3 {
  color: var(--muted);
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  margin: 0;
}
#library #zen .zen-rail > h3 {
  margin: 8px 8px 10px;
}
#library #zen :deep(:is(button, summary)) {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 9px;
  text-align: start;
}
#library #zen :deep(button:where(:not(.item-row))) {
  border: 0;
  border-radius: 10px;
  color: inherit;
  background: transparent;
}
#library #zen .zen-rail button {
  width: 100%;
  min-height: 44px;
  gap: 6px;
  margin-bottom: 4px;
  font: inherit;
}
#library #zen .zen-rail button .space-label {
  white-space: normal;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
@media (hover: hover) {
  #library #zen .zen-empty button:enabled:hover,
  #library #zen :deep(button:where(:not(.item-row)):enabled:hover),
  #library #zen :deep(summary:hover),
  #library #zen .zen-rail button[aria-pressed='false']:hover {
    background: var(--soft);
  }
  #library #zen :deep(summary:hover::after) {
    border-color: var(--accent);
  }
}
#library #zen :deep(summary:focus-visible) {
  background: var(--selection);
}
#library #zen :deep(summary:is(:focus-visible, :active)::after) {
  border-color: var(--accent);
}
#library #zen :deep(summary:active) {
  background: var(--line);
}
#library #zen .zen-rail button[aria-pressed='true'] {
  background: var(--paper);
  color: var(--accent);
  box-shadow:
    inset 4px 0 currentColor,
    0 2px 6px #15163818;
}
#library #zen .zen-rail button[aria-pressed='true'] .zen-count {
  background: var(--accent);
  color: var(--paper);
}
#library #zen .zen-rail button:focus-visible {
  outline-offset: 1px;
}
@media (forced-colors: active) {
  #library #zen .zen-rail button[aria-pressed='true'] {
    position: relative;
  }
  #library #zen .zen-rail button[aria-pressed='true']::before {
    content: '';
    position: absolute;
    inset-block: 20%;
    inset-inline-start: 4px;
    border-inline-start: 4px solid Highlight;
  }
}
#library #zen :deep(small) {
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
}
#library #zen :deep(summary) {
  min-height: 44px;
  list-style: none;
  font-weight: 600;
  cursor: pointer;
  border-radius: 8px;
}
#library #zen :deep(summary::after) {
  content: '';
  flex: none;
  width: 8px;
  height: 8px;
  margin-inline: auto 6px;
  border: solid var(--muted);
  border-width: 2px 2px 0 0;
  transform: rotate(45deg);
}
#library #zen :deep(details[open] > summary::after) {
  transform: rotate(135deg);
}
#library #zen :deep(summary::-webkit-details-marker) {
  display: none;
}
#library #zen .zen-section + .zen-section {
  margin-top: 6px;
  border-top: 1px solid var(--line);
  padding-top: 4px;
}
#library #zen .zen-more > summary {
  color: var(--accent);
  font-size: 14px;
}
@container (max-width: 900px) {
  #library #zen:not([hidden]) {
    grid-template-columns: minmax(0, 1fr);
    margin-top: 8px;
    padding: 4px;
    gap: 6px;
  }
  #library .zen-rail {
    display: flex;
    align-items: center;
    gap: 6px;
    scroll-padding-inline: 5px;
    overscroll-behavior-inline: contain;
  }
  #library #zen .zen-rail button {
    width: max-content;
    max-width: min(85%, 18rem);
    flex: none;
    margin: 0;
  }
  #library #zen .zen-rail h3 {
    display: none;
  }
}
@container (max-width: 660px) {
  #library .zen-panel {
    padding: 4px;
  }
  #library #zen :deep(summary) {
    padding-inline: 5px;
    gap: 6px;
  }
}
</style>
