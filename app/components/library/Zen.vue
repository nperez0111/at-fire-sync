<script setup lang="ts">
import LibraryZenEntries from './ZenEntries.vue'
import LibraryZenMark from './ZenMark.vue'
import LibraryZenProgress from './ZenProgress.vue'
import { computed, ref, watchPostEffect } from 'vue'
import type { ZenNode } from '../../../src/client/zen'
const { state, actions, query } = useLibrary()
const rail = ref<HTMLElement>()
const current = computed(
  () =>
    state.value.zen?.spaces.find((space) => space.id === state.value.zenId) ??
    state.value.zen?.spaces[0],
)
watchPostEffect(() => {
  if (!current.value || !rail.value) return
  const selected = rail.value.querySelector<HTMLElement>('[aria-pressed=true]')
  if (selected) rail.value.scrollLeft = selected.offsetLeft - rail.value.offsetLeft
})
function filter(rows: ZenNode[]): ZenNode[] {
  if (!query.value) return rows
  return rows.flatMap((row) => {
    if (`${row.label} ${row.url}`.toLowerCase().includes(query.value)) return [row]
    const entries = filter(row.entries)
    return entries.length ? [{ ...row, entries }] : []
  })
}
const sections = computed(() => {
  // Group workspace entries only. Zen controls the order within each folder.
  const groups: Record<string, ZenNode[]> = { Essentials: [], Pinned: [], Tabs: [] }
  for (const row of current.value?.entries ?? [])
    groups[row.essential ? 'Essentials' : row.pinned ? 'Pinned' : 'Tabs'].push(row)
  return Object.entries(groups)
    .map(([name, rows]) => ({ name, rows: filter(rows) }))
    .filter((group) => group.rows.length)
})
</script>
<template>
  <template v-if="state.zenError"
    ><p>{{ state.zenError }}</p>
    <button @click="actions.loadSpaces()">Try again</button></template
  >
  <div v-else-if="!state.zen" id="zen">
    <div class="zen-rail">
      <h3>Zen spaces</h3>
      <div v-for="n in 2" :key="n" class="zen-placeholder" aria-hidden="true" />
    </div>
    <div class="zen-panel">
      <LibraryZenProgress />
      <div v-for="n in 5" :key="n" class="zen-placeholder" aria-hidden="true" />
    </div>
  </div>
  <template v-else>
    <p v-if="state.zen.unreadable">
      Some Zen records couldn’t be read. Refresh before editing tabs.
    </p>
    <p v-if="!current">No synced Zen spaces yet.</p>
    <div v-else id="zen">
      <div ref="rail" class="zen-rail">
        <h3>Zen spaces</h3>
        <button
          v-for="space in state.zen.spaces"
          :key="space.id"
          :aria-pressed="space === current"
          @click="actions.selectSpace(space.id)"
        >
          <LibraryZenMark :icon="space.icon" fallback="◉" /><span>{{
            space.label || 'Untitled space'
          }}</span>
        </button>
      </div>
      <div class="zen-panel">
        <h2>
          <LibraryZenMark :icon="current.icon" fallback="◉" />{{
            current.label || 'Untitled space'
          }}
        </h2>
        <template v-for="section in sections" :key="section.name"
          ><h3>{{ section.name }}</h3>
          <div><LibraryZenEntries :rows="section.rows" :parent="current.id" /></div
        ></template>
        <p v-if="!sections.length">
          {{
            query
              ? 'No matching tabs in this space.'
              : 'No tabs here yet. Choose “Send to Zen” on a bookmark to pin it here.'
          }}
        </p>
      </div>
    </div>
  </template>
</template>
