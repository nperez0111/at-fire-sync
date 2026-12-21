<script setup lang="ts">
import { computed } from 'vue'
import { roots, rootFolders, shortcuts } from '../../../src/client/library/navigation'
const props = defineProps<{ rail?: boolean }>()
const { state, actions, query } = useLibrary()
const tabs = computed(() => [
  ...(!props.rail && !state.value.demo
    ? [{ id: 'root', text: 'Firefox bookmarks', glyph: 'folder' }]
    : []),
  ...shortcuts,
  ...(props.rail && state.value.demo && state.value.hasZen
    ? [{ id: 'live', text: 'Zen Spaces', glyph: 'live' }]
    : []),
])
const folders = computed(() => rootFolders(state.value.items, state.value.hiddenRoots))
const branches = computed(() => {
  const { items, expanded, foldersOpen } = state.value
  if (props.rail && !foldersOpen) return []
  const seen = new Set<string>()
  const result: {
    id: string
    title: string
    depth: number
    count: number
    open: boolean
    expandable: boolean
  }[] = []
  function branch(id: string, depth: number) {
    const item = items.get(id)
    if (item?.kind !== 'folder' || seen.has(id)) return
    seen.add(id)
    const children = item.children?.filter((child) => items.get(child)?.kind === 'folder') ?? []
    const open = expanded.has(id)
    result.push({
      id,
      title: item.title,
      depth,
      count: item.children?.length ?? 0,
      open,
      expandable: !!children.length,
    })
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
    v-for="f in branches"
    :key="f.id"
    class="branch"
    :style="{ paddingInlineStart: `${Math.min(f.depth, 5) * 14}px` }"
  >
    <button
      class="item-row"
      type="button"
      :title="f.title"
      :aria-current="!query && state.folder === f.id ? 'page' : undefined"
      @click="actions.go(f.id)"
    >
      <LibraryIcon :name="roots.has(f.id) ? f.id : 'folder'" /><span
        :class="{ 'built-in': roots.has(f.id) }"
        >{{ f.title }}</span
      ><span v-if="f.count || (!state.demo && !f.depth)" class="folder-size">{{ f.count }}</span>
    </button>
    <LibraryCommand
      v-if="f.expandable"
      glyph="next"
      :label="`${f.open ? 'Collapse' : 'Expand'} ${f.title}`"
      :aria-expanded="f.open"
      @click="actions.toggle(f.id)"
    />
  </div>
  <button v-if="state.hiddenRoots.size" class="restore-roots" @click="restore">
    Show hidden folders ({{ state.hiddenRoots.size }})
  </button>
</template>
