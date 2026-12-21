<script setup lang="ts">
import type { Platform } from './devices'

defineProps<{ device: Platform }>()
</script>

<template>
  <svg
    width="23"
    height="23"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path v-if="device === 'configure'" d="M4 17V5h16v12M1 18h22l-2 2H3Z" />
    <path
      v-else-if="device === 'ios'"
      fill="currentColor"
      stroke="none"
      d="M16.8 1c.2 2.7-2.2 5.3-4.8 5.2C11.8 3.8 14.1 1.3 16.8 1Z
         M20.5 8.6a5.1 5.1 0 0 0 .7 9c-.8 2-2.9 5.5-4.9 5.4-1.4 0-2.1-.9-4-.9s-2.7.9-4 .9
         C6 23 2.8 17.6 2.8 13.1c0-4 2.5-6.7 5.8-6.7 1.6 0 3 1 3.8 1s2.3-1.1 4.1-1.1
         c1.7 0 3.1.8 4 2.3Z"
    />
    <path v-else d="M2 17a10 10 0 0 1 20 0ZM7 8 4 3m13 5 3-5M7 13h.2M17 13h.2" />
  </svg>
</template>
