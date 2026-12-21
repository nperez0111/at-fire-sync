<script setup lang="ts">
defineProps<{ headingId: string; title: string }>()
</script>

<template>
  <header>
    <h1 :id="headingId">{{ title }}</h1>
    <p :id="`${headingId}-privacy`">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2 4 5v6q0 7 8 11 8-4 8-11V5Z M8.5 11.5l2.5 2.5 5-5" />
      </svg>
      Decrypted and searched in this browser.
    </p>
  </header>
</template>

<style scoped>
header,
p {
  display: flex;
  align-items: center;
}
header {
  flex-wrap: wrap;
  gap: 0.4rem 1rem;
  padding-bottom: 0.25rem;
}
h1 {
  font-size: 1.75rem;
  letter-spacing: -0.035em;
}
p {
  gap: 0.35rem;
  color: var(--muted);
  font-size: 0.8rem;
}
svg {
  flex: none;
  width: 1rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
}
/* The mobile workspace header already displays the destination. */
@media (max-width: 780px) {
  h1 {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
