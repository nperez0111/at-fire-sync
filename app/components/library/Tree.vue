<script setup lang="ts">
import { computed } from 'vue'
import { roots } from '../../../src/client/library/navigation'
const props = defineProps<{ rail?: boolean }>()
const { state, actions, query } = useLibrary()
const tabs = computed(() => [
  { id: undefined, text: 'All bookmarks', glyph: 'all' },
  { id: 'recent', text: 'Recently added', glyph: 'recent' },
  ...(props.rail && state.value.hasZen ? [{ id: 'live', text: 'Live tabs', glyph: 'live' }] : []),
])
const branches = computed(() => {
  const { items, expanded, hiddenRoots } = state.value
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
  for (const id of roots.keys()) if (!hiddenRoots.has(id)) branch(id, 0)
  return result
})
function restore(event: MouseEvent) {
  ;(event.currentTarget as HTMLElement).closest('nav')?.querySelector('button')?.focus()
  actions.value.restore()
}
</script>
<template>
  <LibraryCommand
    v-for="tab in tabs"
    :key="tab.glyph"
    :glyph="tab.glyph"
    :title="tab.text"
    :aria-current="!query && state.folder === tab.id ? 'page' : undefined"
    @click="actions.go(tab.id)"
    >{{ tab.text }}</LibraryCommand
  >
  <small>Firefox folders</small>
  <div
    v-for="f in branches"
    :key="f.id"
    class="branch"
    :style="{ paddingInlineStart: `${Math.min(f.depth, 5) * 14}px` }"
  >
    <button
      type="button"
      :title="f.title"
      :aria-current="!query && state.folder === f.id ? 'page' : undefined"
      @click="actions.go(f.id)"
    >
      <LibraryIcon :name="roots.has(f.id) ? f.id : 'folder'" /><span>{{ f.title }}</span
      ><span v-if="f.count" class="folder-size">{{ f.count }}</span>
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
