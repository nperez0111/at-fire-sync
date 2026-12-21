<script setup lang="ts">
defineProps<{ href: string }>()
</script>

<template>
  <a class="back" :href="href">
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
      <path d="M20 12H4m7-7-7 7 7 7" />
    </svg>
    <slot />
  </a>
</template>

<style scoped>
.back {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  max-width: 100%;
  font: 600 15px/1.4 var(--sans);
  text-decoration: none;
}
.back:is(:hover, :focus-visible) {
  text-decoration: underline;
}
svg {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
