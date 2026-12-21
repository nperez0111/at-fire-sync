<template>
  <p class="skipped"><slot /></p>
</template>

<style scoped>
.skipped {
  padding: 0.6rem 0.75rem;
  margin-block: 0.65rem;
  background: var(--panel);
  border-radius: 0.6rem;
  font-size: 0.8rem;
  color: var(--muted);
}
</style>
