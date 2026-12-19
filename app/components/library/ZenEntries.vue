<script setup lang="ts">
import LibraryZenMark from './ZenMark.vue'
import { computed } from 'vue'
import type { ZenNode } from '../../../src/client/zen'
import { webLink } from '../../../src/client/bookmark-links'
defineOptions({ name: 'ZenEntries' })
const { rows, parent } = defineProps<{ rows: ZenNode[]; parent: string }>()
const { state, actions, canCreate, query } = useLibrary()
const entries = computed(() =>
  rows.map((item) => ({
    item,
    target: webLink(item.url),
    label: item.label || item.url,
    canEdit:
      !state.value.busy &&
      !state.value.zen?.unreadable &&
      !state.value.zen?.protectedTabs.has(item.id),
  })),
)
function toggle(event: Event, id: string) {
  const element = event.currentTarget as HTMLDetailsElement
  if (!query.value && element.isConnected) actions.value.expandZen(id, element.open)
}
</script>
<template>
  <template v-for="{ item, label, target, canEdit } in entries" :key="item.id">
    <details
      v-if="item.kind === 'folder'"
      :open="!!query || state.zenExpanded.has(item.id)"
      @toggle="toggle($event, item.id)"
    >
      <summary>{{ item.label || 'Folder' }}</summary>
      <div v-if="item.entries.length"><ZenEntries :rows="item.entries" :parent="item.id" /></div>
    </details>
    <div v-else class="zen-row">
      <component
        :is="target ? 'a' : 'div'"
        class="zen-tab"
        :title="item.url"
        :href="target?.href"
        :rel="target ? 'noopener noreferrer' : undefined"
        :target="target ? '_blank' : undefined"
      >
        <LibraryZenMark
          :icon="item.icon"
          :fallback="target?.hostname[0]?.toUpperCase() || '•'"
        /><span dir="auto"
          >{{ label || 'Untitled tab' }}<small>{{ target?.host || item.url }}</small></span
        >
      </component>
      <LibraryCommand
        v-if="target && canCreate && !state.busy"
        glyph="all"
        :label="`Bookmark ${label}`"
        title="Save to bookmarks"
        @click="actions.show('saveTab', 'Save bookmark', { item, canEdit })"
      />
      <LibraryCommand
        v-if="canEdit || target"
        glyph="more"
        :label="`Actions for ${label}`"
        :aria-expanded="state.overlay?.item === item && !!state.overlay.trigger"
        @click="actions.popup($event.currentTarget, label, { item, tab: true, parent, canEdit })"
      />
    </div>
  </template>
</template>
