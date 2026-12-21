<script setup lang="ts">
import { computed } from 'vue'
import { roots, path } from '../../../src/client/library/navigation'
const { state, actions, query, current, visible, live, canCreate } = useLibrary()
const atRoot = computed(() => state.value.folder === 'root' && !query.value)
const heading = computed(() =>
  live.value
    ? 'Zen Spaces'
    : query.value
      ? 'Search results'
      : atRoot.value
        ? 'Firefox bookmarks'
        : (current.value?.title ??
          (state.value.folder === 'recent' ? 'Recently added' : 'All bookmarks')),
)
const ancestors = computed(() => {
  if (live.value || atRoot.value) return []
  const folders = query.value ? [] : path(state.value.items, state.value.folder).slice(0, -1)
  return state.value.demo ? folders : [{ id: 'root', title: 'Bookmarks' }, ...folders]
})
</script>
<template>
  <nav v-if="ancestors.length" class="crumbs" aria-label="Bookmark path">
    <template v-for="(f, index) in ancestors" :key="f.id">
      <LibraryIcon v-if="index" name="next" />
      <button
        :title="index === ancestors.length - 1 ? `Up to ${f.title}` : f.title"
        @click="actions.go(f.id)"
      >
        <LibraryIcon v-if="index === ancestors.length - 1" name="up" />
        <span>{{ f.title }}</span>
      </button>
    </template>
    <span class="sr-only" aria-current="page">{{ heading }}</span>
  </nav>
  <h2 :title="heading" :class="{ 'sr-only': atRoot && state.compact && !state.stale }">
    {{ heading }}
  </h2>
  <div v-if="atRoot && !state.stale" class="root-summary">
    <span>{{ `${visible.length} ${visible.length === 1 ? 'folder' : 'folders'}` }}</span>
    <LibraryDestinationHint
      v-if="canCreate && visible.length"
      id="new-destination"
      :hidden="visible.some((item) => item.id === 'unfiled')"
    />
  </div>
  <small v-else-if="visible.length" :class="{ 'result-count': query }">{{ visible.length }}</small>
  <LibraryCommand
    v-if="!query && current && !roots.has(current.id) && !state.busy && !state.stale"
    glyph="more"
    label="Folder actions"
    title="Folder actions"
    :aria-expanded="state.overlay?.item === current && !!state.overlay.trigger"
    @click="actions.popup($event.currentTarget, current.title, { item: current })"
  />
</template>
