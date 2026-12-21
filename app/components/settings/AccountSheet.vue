<script setup lang="ts">
import AccountBack from './AccountBack.vue'

defineProps<{ backHref: string; backLabel: string; heading: string; did?: string }>()
</script>

<template>
  <section class="sheet">
    <AccountBack :href="backHref">{{ backLabel }}</AccountBack>
    <h1>{{ heading }}</h1>
    <p v-if="did !== undefined">Atmosphere account ID <code>{{ did }}</code></p>
    <slot />
  </section>
</template>

<style scoped>
.sheet {
  max-width: 42rem;
  width: 92%;
  margin: clamp(12px, 3vw, 32px) auto 4rem;
  overflow-wrap: anywhere;
  font: 16px/1.5 var(--sans);
}
.sheet h1 {
  margin: 10px 0 16px;
  font-size: clamp(28px, 4vw, 38px);
  text-wrap: balance;
}
.sheet h1 + p:has(code) {
  font-size: 14px;
  margin-block: 0 20px;
  padding: 12px 16px;
  background: var(--soft);
  border-radius: 12px;
}
.sheet code {
  display: block;
  margin-top: 4px;
  font-size: 0.875rem;
  color: var(--ink);
  user-select: all;
}
.sheet > :slotted([role='alert']) {
  padding: 12px 16px;
  border-radius: 10px;
  border-inline-start: 3px solid;
  background: color-mix(in srgb, var(--error) 7%, var(--panel));
  color: var(--error);
  font-weight: 600;
}
.sheet > :slotted(.warning) {
  padding: 1rem;
  border-left: 4px solid var(--error);
  border-radius: 0.5rem;
  background: var(--panel);
  color: var(--ink);
}
</style>
