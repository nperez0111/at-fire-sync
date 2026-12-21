<script setup lang="ts">
import { addressParts } from '../setup/address'

defineProps<{ origin: string; path: '/setup' | '/pair' }>()
</script>

<template>
  <code>
    <template v-for="(part, index) in addressParts(origin)" :key="index">
      <span>{{ part }}</span><wbr />
    </template>
    <span>{{ path }}</span>
  </code>
</template>

<style scoped>
code {
  display: block;
  margin-top: 0.6rem;
  user-select: all;
  font: 550 0.9rem/1.5 var(--sans);
}
span {
  display: inline-block;
  max-width: 100%;
  overflow-wrap: anywhere;
}
</style>
