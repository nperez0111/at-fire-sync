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
<style scoped>
@media (max-width: 780px) {
  #library #library-tabs button {
    flex: 1;
    flex-direction: column;
    padding: 4px;
    gap: 2px;
    font-size: 13px;
    background: transparent;
    color: #d9e2ff;
    border: none;
  }
  #library #library-tabs button[aria-current] {
    color: #ff985c;
    background: #26365f;
    font-weight: 700;
  }
}
</style>
