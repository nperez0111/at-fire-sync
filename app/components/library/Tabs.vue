<script setup lang="ts">
import { computed } from 'vue'
const { state, actions, current, query, live } = useLibrary()
const selected = computed(() =>
  live.value
    ? 'live'
    : query.value
      ? null
      : current.value
        ? 'folder'
        : (state.value.folder ?? 'all'),
)
</script>
<template>
  <LibraryCommand
    glyph="all"
    :aria-current="selected === 'all' ? 'page' : undefined"
    @click="actions.go()"
    >All</LibraryCommand
  >
  <LibraryCommand
    glyph="recent"
    :aria-current="selected === 'recent' ? 'page' : undefined"
    @click="actions.go('recent')"
    >Recent</LibraryCommand
  >
  <LibraryCommand
    glyph="folder"
    :aria-current="selected === 'folder' ? 'page' : undefined"
    aria-haspopup="dialog"
    :aria-expanded="state.overlay?.type === 'folders'"
    @click="actions.show('folders', 'Folders', { trigger: $event.currentTarget })"
    >Folders</LibraryCommand
  >
  <LibraryCommand
    v-if="state.hasZen"
    glyph="live"
    :aria-current="selected === 'live' ? 'page' : undefined"
    @click="actions.go('live')"
    >Live tabs</LibraryCommand
  >
</template>
