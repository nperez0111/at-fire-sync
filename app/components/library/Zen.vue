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
        <div role="status" aria-atomic="true" :class="query ? 'zen-filter' : 'sr-only'">
          <h2>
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
            <button type="button" @click="actions.clearSearch()">Clear filter</button>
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
