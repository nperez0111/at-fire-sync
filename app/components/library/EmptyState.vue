<script setup lang="ts">
defineProps<{ illustration?: 'bookmarks' | 'zen' }>()
const { query } = useLibrary()
</script>
<template>
  <div class="library-empty">
    <img
      v-if="illustration"
      :class="{ 'art-arrival': !query }"
      :src="`/illustrations/empty-${illustration}.svg`"
      width="168"
      height="112"
      alt=""
    />
    <slot />
  </div>
</template>
<style scoped>
.library-empty {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 10px;
  padding: clamp(24px, 7svh, 80px) 12px;
  text-align: center;
  overflow-wrap: anywhere;
}
img {
  max-width: 100%;
  height: auto;
  margin-bottom: 6px;
}
.library-empty :deep(h3) {
  font-size: 1.35rem;
  line-height: 1.25;
  letter-spacing: -0.025em;
  margin: 0;
  text-wrap: balance;
}
.library-empty :deep(p) {
  margin: 0;
  max-width: 43ch;
  text-wrap: balance;
  color: var(--muted);
  line-height: 1.5;
  font-size: 15px;
}
@media (max-height: 700px), (max-width: 480px) {
  .library-empty {
    padding-block: 14px;
    gap: 8px;
  }
  img {
    width: 120px;
    margin: 0;
  }
}
</style>
