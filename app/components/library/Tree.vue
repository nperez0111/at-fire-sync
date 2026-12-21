<script setup lang="ts">
import { computed } from 'vue'
import type { BookmarkItem } from '../../../src/client/library/controller'
import { roots, rootFolders, shortcuts } from '../../../src/client/library/navigation'
const props = defineProps<{ rail?: boolean }>()
const { state, actions, query } = useLibrary()
const tabs = computed(() => {
  const tabs = [...shortcuts]
  if (!props.rail && !state.value.demo)
    tabs.unshift({ id: 'root', text: 'Firefox bookmarks', glyph: 'folder' })
  if (props.rail && state.value.demo && state.value.hasZen)
    tabs.push({ id: 'live', text: 'Zen Spaces', glyph: 'live' })
  return tabs
})
const folders = computed(() => rootFolders(state.value.items, state.value.hiddenRoots))
const branches = computed(() => {
  const { items, expanded, foldersOpen } = state.value
  if (props.rail && !foldersOpen) return []
  const seen = new Set<string>()
  const result: {
    item: BookmarkItem
    depth: number
    open: boolean
    expandable: boolean
  }[] = []
  function branch(id: string, depth: number) {
    const item = items.get(id)
    if (item?.kind !== 'folder' || seen.has(id)) return
    seen.add(id)
    const children = item.children?.filter((child) => items.get(child)?.kind === 'folder') ?? []
    const open = expanded.has(id)
    result.push({ item, depth, open, expandable: !!children.length })
    if (open) for (const child of children) branch(child, depth + 1)
  }
  for (const { id } of folders.value) branch(id, 0)
  return result
})
function restore(event: MouseEvent) {
  ;(event.currentTarget as HTMLElement).closest('.folder-tree')?.querySelector('button')?.focus()
  if (props.rail && !state.value.foldersOpen) actions.value.toggleFolders()
  actions.value.restore()
}
</script>
<template>
  <LibraryCommand
    v-for="tab in tabs"
    :key="tab.glyph"
    class="item-row"
    :glyph="tab.glyph"
    :title="tab.text"
    :aria-current="!query && state.folder === tab.id ? 'page' : undefined"
    @click="actions.go(tab.id)"
    >{{ tab.text }}</LibraryCommand
  >
  <small v-if="!rail">Firefox folders</small>
  <LibraryCommand
    v-else-if="folders.length"
    class="item-row"
    glyph="next"
    :aria-expanded="state.foldersOpen"
    @click="actions.toggleFolders()"
    >Firefox folders</LibraryCommand
  >
  <div
    v-for="{ item, depth, open, expandable } in branches"
    :key="item.id"
    class="branch"
    :style="{ paddingInlineStart: `${Math.min(depth, 5) * 14}px` }"
  >
    <button
      class="item-row"
      type="button"
      :title="item.title"
      :aria-current="!query && state.folder === item.id ? 'page' : undefined"
      @click="actions.go(item.id)"
    >
      <LibraryIcon :name="roots.has(item.id) ? item.id : 'folder'" />
      <span :class="{ 'built-in': roots.has(item.id) }">{{ item.title }}</span>
      <span v-if="item.children?.length || (!state.demo && !depth)" class="folder-size">
        {{ item.children?.length ?? 0 }}
      </span>
    </button>
    <LibraryCommand
      v-if="expandable"
      glyph="next"
      :label="`${open ? 'Collapse' : 'Expand'} ${item.title}`"
      :aria-expanded="open"
      @click="actions.toggle(item.id)"
    />
  </div>
  <button v-if="state.hiddenRoots.size" class="restore-roots" @click="restore">
    Show hidden folders ({{ state.hiddenRoots.size }})
  </button>
</template>
<style scoped>
#library .branch {
  display: flex;
  align-items: center;
  gap: 0;
}
@media (prefers-reduced-motion: no-preference) {
  #library .folder-tree button :deep(svg) {
    transition:
      transform 160ms var(--motion-ease),
      scale 140ms var(--motion-ease),
      color 140ms var(--motion-ease);
  }
  #library .folder-tree button:active :deep(svg) {
    scale: 0.9;
  }
}
#library #folders button[aria-current] {
  background: var(--panel);
  color: #ff985c;
}
#library #folders button[aria-current] .folder-size {
  color: inherit;
}
#library .folder-tree small {
  display: block;
  margin-top: 26px;
  padding: 0 12px 8px;
  text-transform: uppercase;
  letter-spacing: 0.11em;
  font-size: 11px;
  font-weight: 700;
}
#library .folder-tree button:where(:not(.icon-button)) {
  text-align: left;
  width: 100%;
  padding: 8px 12px;
  min-width: 0;
}
#library .folder-tree button:where(:not(.item-row)) {
  background: transparent;
  border: none;
}
#library .folder-tree button {
  font-size: 14px;
  min-height: 40px;
  font-weight: 500;
}
#library .folder-size {
  margin-left: auto;
  font-size: 12px;
  color: var(--muted);
  flex: none;
  font-variant-numeric: tabular-nums;
}
#library .branch:has(.icon-button) .folder-size {
  display: none;
}
#library .branch .icon-button {
  width: 34px;
}
#library .branch .icon-button :deep(svg) {
  width: 16px;
}
#library .folder-tree button[aria-expanded='true'] :deep(svg) {
  transform: rotate(90deg);
}
#library .folder-tree button :deep(svg) {
  color: var(--muted);
}
#library .folder-tree button:is(:focus-visible, :active, [aria-expanded='true']) :deep(svg) {
  color: var(--accent);
}
#library .folder-tree button:focus-visible {
  background: var(--selection);
}
@media (hover: hover) {
  #library .folder-tree button:hover :deep(svg) {
    color: var(--accent);
  }
  #library .branch .icon-button:enabled:hover {
    background: var(--selection);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
}
#library .folder-tree button[aria-current] {
  background: var(--selection);
  color: var(--accent);
  font-weight: 650;
}
#library .folder-tree button[aria-current] :deep(svg) {
  color: inherit;
  fill: color-mix(in srgb, currentColor 16%, transparent);
}
#library .folder-tree > button:first-child[aria-current] :deep(svg) {
  fill: currentColor;
}
#library .branch button > span.built-in {
  white-space: normal;
  overflow-wrap: anywhere;
}
#library .restore-roots {
  color: var(--muted);
  font-size: 14px;
  margin-top: 12px;
  border: none;
  background: transparent;
  font-weight: 500;
}
@media (max-width: 780px) {
  #library .action-sheet .branch .icon-button {
    width: 44px;
    background: var(--panel);
    color: var(--accent);
  }
  #library .action-sheet .branch {
    gap: 6px;
    margin-block: 6px;
  }
  #library .action-sheet .branch .item-row > span:first-of-type {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  #library .action-sheet .folder-tree small {
    border-top: 1px solid var(--hairline);
    margin-top: 8px;
    padding-top: 16px;
  }
}
</style>
