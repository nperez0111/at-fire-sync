<script setup lang="ts">
import { elapsed, recordedDate } from './elapsed'

const { seconds, now } = defineProps<{ seconds?: number; now?: number }>()
const local = ref(false)
onMounted(() => {
  local.value = true
})
const date = computed(() => recordedDate(seconds))
const label = computed(() => {
  const value = date.value
  if (!value) return
  if (!local.value) return `${value.toUTCString().slice(5, 25)} UTC`
  if (now) {
    const age = now - value.getTime()
    if (age >= 0 && age < 30 * 86_400_000) return elapsed(value, now)
  }
  return value.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
})
</script>

<template>
  <time
    v-if="date"
    :datetime="date.toISOString()"
    :title="local ? date.toLocaleString() : undefined"
    >{{ label }}</time
  >
  <span v-else>Not recorded</span>
</template>

<style scoped>
time {
  display: inline-block;
  max-width: 100%;
  text-wrap: balance;
  vertical-align: baseline;
}
</style>
