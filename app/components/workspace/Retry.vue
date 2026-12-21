<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{ seconds: number }>()
const heading = ref<HTMLElement>()
const ready = ref(false)
let timer: number
onMounted(() => {
  heading.value?.focus()
  timer = window.setTimeout(() => (ready.value = true), props.seconds * 1000)
})
onUnmounted(() => window.clearTimeout(timer))

function retry() {
  window.location.reload()
}
</script>

<template>
  <main class="sheet">
    <h1 ref="heading" tabindex="-1">Too many requests</h1>
    <p role="status">
      <template v-if="ready">You can try again now.</template>
      <template v-else
        >Wait {{ seconds }} {{ seconds === 1 ? 'second' : 'seconds' }} before trying
        again.</template
      >
    </p>
    <button type="button" :disabled="!ready" @click="retry">Try again</button>
  </main>
</template>
