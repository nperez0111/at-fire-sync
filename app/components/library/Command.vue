<script setup lang="ts">
defineProps<{ glyph: string; label?: string }>()
</script>
<template>
  <button type="button" :class="{ 'icon-button': label }" :aria-label="label">
    <LibraryIcon :name="glyph" />
    <span v-if="$slots.default"><slot /></span>
  </button>
</template>
<style scoped>
#library .icon-button {
  text-align: left;
  min-width: 0;
  font-size: 15px;
  font-weight: 500;
  background: transparent;
  border: none;
}
#library button.icon-button {
  flex: none;
  width: 44px;
  justify-content: center;
  color: var(--muted);
  padding: 0;
}
@media (hover: hover) {
  #library .icon-button:hover {
    background: var(--selection);
  }
}
</style>
