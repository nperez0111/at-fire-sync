<script setup lang="ts">
const { state } = useLibrary()
</script>
<template>
  <span>{{
    state.items.get('unfiled')?.kind === 'folder'
      ? 'Default folder: Other Bookmarks'
      : 'Choose a folder when saving'
  }}</span>
</template>
