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
      <LibraryItemActions
        v-if="canEdit || target"
        :item="item"
        :title="label"
        :tab="{ parent, canEdit }"
      />
    </div>
  </template>
</template>
<style scoped>
#library .zen-row:has(:focus-visible, [aria-expanded='true']) {
  background: var(--selection);
  --action-color: var(--ink);
}
@media (hover: hover) {
  #library .zen-row:has(a, button):hover {
    background: var(--selection);
    --action-color: var(--ink);
  }
  #library .zen-tab[href]:hover .zen-title {
    color: var(--accent);
  }
  #library #zen .zen-row button:enabled:hover {
    background: var(--accent);
    color: var(--paper);
  }
}
#library #zen .zen-row button:is(:focus-visible, [aria-expanded='true']) {
  background: var(--accent);
  color: var(--paper);
}
#library #zen .zen-row button:enabled:active {
  background: var(--ink);
  color: var(--paper);
}
#library .zen-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
#library .zen-text small {
  white-space: nowrap;
}
#library .zen-title {
  font-weight: 600;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
  overflow-wrap: anywhere;
}
#library .zen-tab:focus-visible .zen-title {
  color: var(--accent);
}
#library .zen-tab {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 9px;
  text-align: start;
}
#library #zen .zen-tab {
  padding-block: 8px;
  line-height: 1.4;
  min-height: 56px;
}
#library .zen-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  border-radius: 10px;
  padding-inline-end: 4px;
}
#library #zen .zen-row button {
  width: 44px;
  height: 44px;
  color: var(--action-color, var(--muted));
}
#library #zen .zen-row button :deep(svg) {
  width: 19px;
  height: 19px;
  stroke-width: 2;
}
@media (prefers-reduced-motion: no-preference) {
  #library .zen-row,
  #library .zen-title,
  #library #zen .zen-row button {
    transition:
      background-color 140ms var(--motion-ease),
      color 140ms var(--motion-ease);
  }
  #library #zen .zen-row button :deep(svg) {
    transition: transform 140ms var(--motion-ease);
  }
  #library #zen .zen-row button:active :deep(svg) {
    transform: scale(0.88);
  }
}
#library #zen details > small {
  padding: 4px 9px 10px;
}
#library #zen .zen-folder > summary::before {
  content: '';
  flex: 0 0 28px;
  height: 22px;
  background: url('/zen-folder.svg') center / contain no-repeat;
}
#library #zen .zen-folder[open] > summary::before {
  background-image: url('/zen-folder-open.svg');
}
#library #zen .zen-folder > div {
  margin-top: 4px;
  padding-inline-start: 16px;
}
@container (max-width: 660px) {
  #library .zen-title {
    -webkit-line-clamp: 2;
  }
  #library #zen .zen-folder > div {
    padding-inline-start: 6px;
    border-inline-start: 1px solid var(--line);
  }
  #library #zen .zen-folder .zen-folder .zen-folder > div {
    padding-inline-start: 0;
    border: 0;
  }
  #library #zen .zen-tab {
    gap: 6px;
    padding: 8px 4px;
  }
  #library .zen-tab .zen-icon {
    flex-basis: 20px;
    width: 20px;
  }
  #library #zen .zen-folder > summary::before {
    flex-basis: 20px;
  }
}
</style>
