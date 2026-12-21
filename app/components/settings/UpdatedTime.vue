<script setup lang="ts">
import { computed } from 'vue'
import { elapsed, recordedDate } from './elapsed'

const { seconds, now } = defineProps<{ seconds?: number; now: number }>()
const date = computed(() => recordedDate(seconds))
const local = computed(() => (now ? date.value?.toLocaleString() : undefined))
</script>

<template>
  <span v-if="date">
    Updated
    <time :datetime="date.toISOString()" :title="local">
      <template v-if="now"
        >{{ elapsed(date, now) }}<span class="sr-only"> ({{ local }})</span></template
      >
      <template v-else>{{ date.toUTCString() }}</template>
    </time>
  </span>
  <span v-else>Update time unavailable</span>
</template>
