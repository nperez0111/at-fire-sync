<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ count: number; unit: string; suffix?: string }>()
const label = computed(() => {
  const { count, unit, suffix } = props
  const noun = count === 1 ? unit : unit === 'match' ? 'matches' : `${unit}s`
  return `${count.toLocaleString()} ${noun}${suffix ? ` ${suffix}` : ''}`
})
</script>

<template>
  <span role="status">{{ label }}<slot /></span>
</template>
