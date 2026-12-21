<template>
  <div class="summary"><slot /></div>
</template>

<style scoped>
.summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.4rem;
  color: var(--muted);
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
}
.summary > :slotted(:last-child:not(:only-child)) {
  margin-left: auto;
}
</style>
