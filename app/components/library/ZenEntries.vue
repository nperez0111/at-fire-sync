<script setup lang="ts">
import LibraryZenMark from './ZenMark.vue'
import { computed } from 'vue'
import type { ZenNode } from '../../../src/client/zen'
import { webLink } from '../../../src/client/bookmark-links'
defineOptions({ name: 'ZenEntries' })
const { rows, parent } = defineProps<{ rows: ZenNode[]; parent: string }>()
const { state, actions, canSaveTab, saveTab, query } = useLibrary()
const entries = computed(() =>
  rows.map((item) => ({
    item,
    target: webLink(item.url),
    label: item.label || item.url || 'Untitled tab',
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
      class="zen-folder"
      :open="!!query || state.zenExpanded.has(item.id)"
      @toggle="toggle($event, item.id)"
    >
      <summary><bdi>{{ item.label || 'Folder' }}</bdi></summary>
      <div v-if="item.entries.length" class="item-row-group">
        <ZenEntries :rows="item.entries" :parent="item.id" />
      </div>
      <small v-else>No tabs to show in this folder.</small>
    </details>
    <div v-else class="zen-row">
      <component
        :is="target ? 'a' : 'div'"
        class="zen-tab"
        :class="{ 'item-row': target }"
        :title="item.url && label !== item.url ? `${label}\n${item.url}` : label"
        :href="target?.href"
        :rel="target ? 'noopener noreferrer' : undefined"
        :target="target ? '_blank' : undefined"
      >
        <LibraryZenMark
          tab
          :icon="item.icon"
          :fallback="target?.hostname[0]?.toUpperCase() || '•'"
        />
        <span class="zen-text">
          <bdi class="zen-title">{{ label }}</bdi>
          <small v-if="target || item.url" dir="auto">{{ target?.host || item.url }}</small>
        </span>
      </component>
      <LibraryCommand
        v-if="target && canSaveTab"
        glyph="all"
        :label="`Save to Firefox bookmarks… ${label}`"
        title="Save to Firefox bookmarks…"
        @click="saveTab(item, canEdit)"
      />
      <LibraryCommand
        v-if="!state.preview && (canEdit || target)"
        glyph="more"
        :label="`Actions for ${label}`"
        :title="`Actions for ${label}`"
        :aria-haspopup="state.compact ? 'dialog' : undefined"
        :aria-expanded="state.overlay?.item === item && !!state.overlay.trigger"
        @click="actions.popup($event.currentTarget, label, { item, tab: true, parent, canEdit })"
      />
    </div>
  </template>
</template>
