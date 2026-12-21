<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

const { label, value } = defineProps<{ label: string; value: string }>()
const field = ref<HTMLElement>()
const state = ref<'idle' | 'copying' | 'copied' | 'manual'>('idle')
let timer: ReturnType<typeof setTimeout>
onBeforeUnmount(() => clearTimeout(timer))

async function copy() {
  if (state.value === 'copying') return
  clearTimeout(timer)
  state.value = 'copying'
  try {
    await navigator.clipboard.writeText(value)
    if (!field.value) return
    state.value = 'copied'
    timer = setTimeout(() => (state.value = 'idle'), 2500)
  } catch {
    if (!field.value) return
    state.value = 'manual'
    window.getSelection()?.selectAllChildren(field.value)
  }
}
</script>

<template>
  <p>
    <span>{{ label }}: <code ref="field">{{ value }}</code></span>
    <button
      type="button"
      :aria-label="`Copy ${label}`"
      :aria-disabled="state === 'copying'"
      :class="{ copied: state === 'copied' }"
      @click="copy"
    >
      {{ state === 'copied' ? 'Copied' : state === 'copying' ? 'Copying…' : 'Copy' }}
    </button>
    <span :class="{ 'sr-only': state !== 'manual' }">
      <template v-if="state === 'copied'">{{ label }} copied.</template>
      <template v-if="state === 'manual'"
        >Copy failed. Select the ID and copy it manually.</template
      >
    </span>
  </p>
</template>

<style scoped>
p {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 6px;
  color: var(--muted);
  font-size: 0.875rem;
}
code {
  color: var(--ink);
  user-select: all;
}
button {
  min-width: 5rem;
  min-height: 44px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--accent);
  font: 600 14px var(--sans);
  cursor: pointer;
}
button:is(.copied, :hover, :focus-visible, :active) {
  background: var(--soft);
}
button[aria-disabled='true'] {
  cursor: wait;
}
@media (prefers-reduced-motion: no-preference) {
  button {
    transition: background-color 160ms ease-out;
  }
}
</style>
