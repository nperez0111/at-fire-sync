<script setup lang="ts">
const { state, actions, live } = useLibrary()
</script>
<template>
  <LibraryCommand glyph="all" :aria-current="!live ? 'page' : undefined" @click="actions.go()"
    >Bookmarks</LibraryCommand
  >
  <LibraryCommand
    v-if="state.hasZen"
    glyph="live"
    :aria-current="live ? 'page' : undefined"
    @click="actions.go('live')"
    >Zen Spaces</LibraryCommand
  >
</template>
