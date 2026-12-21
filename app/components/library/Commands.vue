<script setup lang="ts">
import { computed } from 'vue'
import { webLink } from '../../../src/client/bookmark-links'
import type { BookmarkItem, Overlay } from '../../../src/client/library/controller'
const { overlay } = defineProps<{ overlay: Overlay }>()
const { state, actions, query, canSaveTab, saveTab } = useLibrary()
type Option = { glyph: string; text: string; run: () => void }
const groups = computed(() => {
  const { create, tab, parent: from, canEdit } = overlay
  const { go, editor, show, copy, reload, sendToZen } = actions.value
  if (create)
    return [
      [
        { glyph: 'all', text: 'Bookmark', run: () => editor('bookmark') },
        { glyph: 'folder', text: 'Folder', run: () => editor('folder') },
      ],
    ]
  const primary: Option[] = [],
    edits: Option[] = [],
    order: Option[] = [],
    danger: Option[] = []
  if (tab) {
    const item = overlay.item!
    if (webLink(item.url!)) {
      if (canSaveTab.value)
        primary.push({
          glyph: 'all',
          text: 'Save to Firefox bookmarks…',
          run: () => saveTab(item, canEdit),
        })
      primary.push({ glyph: 'copy', text: 'Copy URL', run: () => copy(item) })
    }
    if (canEdit && state.value.zen?.destinations.some((d) => d.id !== from))
      primary.push({
        glyph: 'move',
        text: 'Move tab…',
        run: () => show('zen', 'Move tab', { item, from }),
      })
    if (canEdit)
      primary.push({
        glyph: 'delete',
        text: 'Close tab…',
        run: () => show('delete', 'Close tab?', { item, tab }),
      })
    return [primary]
  }
  const item = overlay.item as BookmarkItem
  const { id, parentId, title, kind } = item
  const parent = parentId ? state.value.items.get(parentId) : undefined
  const pos = parent?.children?.indexOf(id) ?? -1
  const here = state.value.folder === parentId && !query.value
  if (kind === 'folder' && (state.value.folder !== id || query.value))
    primary.push({ glyph: 'folder', text: 'Open folder', run: () => go(id) })
  if (item.bookmarklet)
    primary.push({
      glyph: 'code',
      text: 'View code',
      run: () => show('copy', 'Bookmarklet code', { item }),
    })
  if (item.url)
    primary.push({
      glyph: 'copy',
      text: item.bookmarklet ? 'Copy code' : 'Copy URL',
      run: () => copy(item),
    })
  if (item.link)
    primary.push({
      glyph: 'share',
      text: 'Share…',
      run: () => show('share', 'Share bookmark', { item }),
    })
  if (pos >= 0 && !here)
    primary.push({ glyph: 'folder', text: 'Show in folder', run: () => go(parentId, id) })
  if (!state.value.busy && !state.value.stale) {
    if (state.value.hasZen && item.link)
      edits.push({ glyph: 'live', text: 'Send to Zen…', run: () => sendToZen(item) })
    if (kind !== 'separator')
      edits.push({
        glyph: 'edit',
        text: item.link ? 'Edit' : 'Rename',
        run: () => editor(kind, item),
      })
    if (parent?.kind === 'folder') {
      edits.push({ glyph: 'move', text: 'Move to…', run: () => editor(kind, item, true) })
      for (const delta of [-1, 1])
        if (pos >= 0 && parent.children?.[pos + delta] && here)
          order.push({
            glyph: delta < 0 ? 'up' : 'down',
            text: delta < 0 ? 'Move up' : 'Move down',
            run: () => reload({ type: 'move', id, parentId: parent.id, position: pos + delta }),
          })
      if (!item.children?.length)
        danger.push({
          glyph: 'delete',
          text: 'Delete…',
          run: () => show('delete', `Delete ${title}?`, { item }),
        })
    }
  }
  return [primary, edits, order, danger].filter((group) => group.length)
})
</script>
<template>
  <div class="commands">
    <small v-if="overlay.create && state.folder === 'root' && !query">
      <LibraryDestinationHint />
    </small>
    <template v-for="(group, i) in groups" :key="i"
      ><hr v-if="i" />
      <LibraryCommand
        v-for="option in group"
        :key="option.text"
        :glyph="option.glyph"
        :class="{ danger: option.glyph === 'delete', 'zen-command': overlay.tab }"
        @click="option.run()"
        >{{ option.text }}</LibraryCommand
      ></template
    >
  </div>
</template>
