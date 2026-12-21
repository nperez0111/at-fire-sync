<script setup lang="ts">
defineProps<{ title: string; detail?: string; clear?: boolean; filters?: boolean }>()
defineEmits<{ reset: [] }>()
</script>

<template>
  <div class="empty">
    <h2>{{ title }}</h2>
    <p v-if="detail">{{ detail }}</p>
    <button v-if="clear || filters" type="button" @click="$emit('reset')">
      {{ filters ? 'Clear filters' : 'Clear search' }}
    </button>
  </div>
</template>

<style scoped>
.empty {
  padding: 2.5rem 1rem;
  text-align: center;
}
h2 {
  font-size: 1.1rem;
  margin: 0;
}
.outlined h2,
.underlined h2 {
  line-height: 1.35;
}
.outlined h2 {
  letter-spacing: -0.015em;
}
p {
  margin-top: 0.35rem;
  color: var(--muted);
  font-size: 0.85rem;
}
.empty button {
  scroll-margin-top: var(--result-scroll-margin, 0);
  margin: 0.75rem auto 0;
  background: var(--soft);
  border-radius: 0.65rem;
  padding: 0.7rem 1rem;
  color: var(--accent);
  cursor: pointer;
  border: 0;
  font: 600 0.85rem var(--sans);
}
.outlined button {
  border: 1px solid var(--line);
  min-height: 44px;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 600;
}
.outlined button:hover {
  border-color: var(--accent);
}
.underlined button:hover {
  text-decoration: underline;
}
.padded button {
  display: flex;
  align-items: center;
  min-height: 44px;
}
</style>
