<script setup lang="ts">
import { computed } from 'vue'
import { roots, path } from '../../../src/client/library/navigation'
const { state, actions, query, current, visible, live } = useLibrary()
const heading = computed(() =>
  live.value
    ? 'Live tabs'
    : query.value
      ? 'Search results'
      : (current.value?.title ??
        (state.value.folder === 'recent' ? 'Recently added' : 'All bookmarks')),
)
const ancestors = computed(() => path(state.value.items, state.value.folder).slice(0, -1))
</script>
<template>
  <span v-if="!query && ancestors.length" class="crumbs"
    ><template v-for="(f, i) in ancestors" :key="f.id"
      ><LibraryIcon v-if="i" name="next" /><button :title="f.title" @click="actions.go(f.id)">
        {{ f.title }}
      </button></template
    ></span
  >
  <h2 :title="heading">{{ heading }}</h2>
  <small v-if="visible.length">{{ visible.length }}</small>
  <LibraryCommand
    v-if="!query && current && !roots.has(current.id) && !state.busy && !state.stale"
    glyph="more"
    label="Folder actions"
    title="Folder actions"
    :aria-expanded="state.overlay?.item === current && !!state.overlay.trigger"
    @click="actions.popup($event.currentTarget, current.title, { item: current })"
  />
</template>
