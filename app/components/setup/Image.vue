<script setup lang="ts">
defineProps<{ file: string; width: number; height: number }>()
</script>

<template>
  <img :src="`/guide-${file}`" alt="" :width="width" :height="height" loading="lazy" />
</template>

<style scoped>
img {
  display: block;
  width: min(100%, 23rem);
  height: auto;
  margin: 0.75rem 0 1.5rem;
  border-radius: 0.9rem;
  border: 1px solid var(--line);
}
</style>
