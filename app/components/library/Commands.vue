<script setup lang="ts">
import { computed } from 'vue'
import { destinations, webLink } from '../../../src/client/bookmark-links'
import type { BookmarkItem, Item, Overlay } from '../../../src/client/library/controller'
const { overlay } = defineProps<{ overlay: Overlay }>()
const { state, actions, query, canSaveTab, saveTab } = useLibrary()
function command(glyph: string, text: string, run: () => void) {
  return { glyph, text, run }
}
function copyCommand(item: Item) {
  return command('copy', item.bookmarklet ? 'Copy code' : 'Copy URL', () =>
    actions.value.copy(item),
  )
}
function shareCommand(item: Item) {
  return command('share', 'Share…', () =>
    actions.value.show('share', overlay.tab ? 'Share tab' : 'Share bookmark', { item }),
  )
}
function tabCommands(item: Item) {
  const { parent: from, canEdit } = overlay
  const { show } = actions.value
  const options = []
  if (item.url && webLink(item.url)) {
    if (canSaveTab.value)
      options.push(command('all', 'Save to Firefox bookmarks…', () => saveTab(item, canEdit)))
    options.push(copyCommand(item), shareCommand(item))
  }
  if (canEdit && state.value.zen?.destinations.some((d) => d.id !== from))
    options.push(command('move', 'Move tab…', () => show('zen', 'Move tab', { item, from })))
  if (canEdit)
    options.push(
      command('delete', 'Close tab…', () => show('delete', 'Close tab?', { item, tab: true })),
    )
  return options
}
function bookmarkGroups(item: BookmarkItem) {
  const { go, editor, show, reload, sendToZen } = actions.value
  const { items, folder, busy, stale, hasZen } = state.value
  const { id, parentId, title, kind } = item
  const parent = parentId ? items.get(parentId) : undefined
  const pos = parent?.children?.indexOf(id) ?? -1
  const here = folder === parentId && !query.value
  const primary = []
  if (kind === 'folder' && (folder !== id || query.value))
    primary.push(command('folder', 'Open folder', () => go(id)))
  if (item.bookmarklet)
    primary.push(command('code', 'View code', () => show('copy', 'Bookmarklet code', { item })))
  if (item.url) primary.push(copyCommand(item))
  if (item.link) primary.push(shareCommand(item))
  if (pos >= 0 && !here) primary.push(command('folder', 'Show in folder', () => go(parentId, id)))
  if (busy || stale) return [primary]

  const edits = []
  if (hasZen && item.link) edits.push(command('live', 'Send to Zen…', () => sendToZen(item)))
  if (kind !== 'separator')
    edits.push(command('edit', item.link ? 'Edit' : 'Rename', () => editor(kind, item)))
  const groups = [primary, edits]
  if (parent?.kind !== 'folder') return groups

  edits.push(command('move', 'Move to…', () => editor(kind, item, true)))
  if (here && pos >= 0) {
    const move = (position: number) => reload({ type: 'move', id, parentId: parent.id, position })
    const order = []
    if (parent.children?.[pos - 1]) order.push(command('up', 'Move up', () => move(pos - 1)))
    if (parent.children?.[pos + 1]) order.push(command('down', 'Move down', () => move(pos + 1)))
    groups.push(order)
  }
  if (!item.children?.length)
    groups.push([command('delete', 'Delete…', () => show('delete', `Delete ${title}?`, { item }))])
  return groups
}
const groups = computed(() => {
  if (overlay.create) {
    const { editor } = actions.value
    const choices = [
      command('all', 'Bookmark', () => editor('bookmark')),
      command('folder', 'Folder', () => editor('folder')),
    ]
    return [choices]
  }
  if (overlay.tab) return [tabCommands(overlay.item!)]
  return bookmarkGroups(overlay.item as BookmarkItem).filter((group) => group.length)
})
</script>
<template>
  <div class="commands">
    <small v-if="overlay.create && state.folder === 'root' && !query">
      <LibraryDestinationHint />
    </small>
    <template v-for="(group, i) in groups" :key="i">
      <hr v-if="i" />
      <LibraryCommand
        v-for="option in group"
        :key="option.text"
        :glyph="option.glyph"
        :title="option.glyph === 'share' ? Object.keys(destinations).join(', ') : undefined"
        :class="{ danger: option.glyph === 'delete' }"
        @click="option.run()"
        >{{ option.text }}</LibraryCommand
      >
    </template>
  </div>
</template>
<style scoped>
#library .commands button:not(.danger) :deep(svg) {
  color: var(--muted);
}
@media (hover: hover) {
  #library .commands button:enabled:hover {
    background: var(--selection);
  }
  #library .commands button:not(.danger):hover :deep(svg) {
    color: var(--accent);
  }
}
#library .commands button:focus-visible {
  background: var(--selection);
}
#library .commands button:not(.danger):focus-visible :deep(svg) {
  color: var(--accent);
}
#library .commands button:enabled:active {
  box-shadow: inset 3px 0 currentColor;
}
#library .commands > small {
  display: block;
  padding: 8px 12px;
}
#library .commands button {
  text-align: left;
  width: 100%;
  padding: 8px 12px;
  min-width: 0;
  font-size: 15px;
  font-weight: 500;
  background: transparent;
  border: none;
  gap: 12px;
  border-radius: 8px;
  min-height: 40px;
}
#library .commands hr {
  margin: 5px 8px;
  border: 0;
  border-top: 1px solid var(--line);
}
#library .commands button.danger:focus-visible {
  background: color-mix(in srgb, var(--error) 10%, transparent);
}
@media (hover: hover) {
  #library .commands button.danger:hover {
    background: color-mix(in srgb, var(--error) 10%, transparent);
  }
}
@media (max-width: 780px) {
  #library .action-sheet .commands button > :deep(span) {
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
</style>
