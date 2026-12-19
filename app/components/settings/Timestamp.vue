<script setup lang="ts">
const { seconds } = defineProps<{ seconds?: number }>()
const local = ref(false)
onMounted(() => {
  local.value = true
})
const date = computed(() => {
  if (!seconds) return
  const value = new Date(seconds * 1000)
  if (Number.isFinite(value.getTime())) return value
})
const label = computed(() => {
  const value = date.value
  if (!value) return
  if (!local.value) return `${value.toUTCString().slice(5, 25)} UTC`
  return value.toDateString() === new Date().toDateString()
    ? `today at ${value.toLocaleTimeString(undefined, { timeStyle: 'short' })}`
    : value.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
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
