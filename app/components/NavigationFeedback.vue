<script setup lang="ts">
// Keep the initial live region empty: the browser announces full document loads.
const { message } = useRouteAnnouncer()
const destination = ref('')
watch(message, (title) => {
  destination.value = title
})
const { isLoading } = useLoadingIndicator({ throttle: 200, hideDelay: 0 })
</script>

<template>
  <span class="sr-only" role="status" aria-atomic="true">{{ destination }}</span>
  <div v-if="isLoading" class="navigation-progress" aria-hidden="true" />
</template>

<style scoped>
.navigation-progress {
  position: fixed;
  inset: 0 0 auto;
  z-index: 1000;
  height: 3px;
  pointer-events: none;
  background: var(--accent);
}
@media (prefers-reduced-motion: no-preference) {
  .navigation-progress {
    width: 35%;
    animation: travel 1.2s ease-in-out infinite alternate;
  }
}
@keyframes travel {
  to {
    transform: translateX(185%);
  }
}
</style>
