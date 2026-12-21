<template>
  <div class="tools"><slot /></div>
</template>

<style scoped>
.tools {
  background: var(--paper);
  padding-block: 0.5rem;
  border-bottom: 1px solid var(--line);
}
/* The sort control can also be inside ResultSummary's slot. */
.tools :deep(.control) {
  min-height: 44px;
  padding: 0.35rem 0.6rem;
  font: 600 0.85rem var(--sans);
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 0.65rem;
  cursor: pointer;
  &:focus-visible,
  &:is(label):focus-within {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  &.active {
    color: var(--accent);
    background: var(--soft);
    border-color: currentColor;
  }
  &:not(.active):hover {
    border-color: var(--border);
  }
}
</style>
