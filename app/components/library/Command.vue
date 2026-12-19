<script setup lang="ts">
defineProps<{ glyph: string; label?: string }>()
</script>
<template>
  <button type="button" :class="{ 'icon-button': label }" :aria-label="label">
    <LibraryIcon :name="glyph" />
    <span v-if="$slots.default"><slot /></span>
  </button>
</template>
