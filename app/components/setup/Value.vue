<script setup lang="ts">
import { onMounted, onUnmounted, ref, useTemplateRef } from 'vue'

const props = defineProps<{ id: string; text: string }>()
const field = useTemplateRef<HTMLElement>('field')
const ready = ref(false)
const message = ref('')
let timer: ReturnType<typeof setTimeout>
onMounted(() => {
  ready.value = true
})
onUnmounted(() => clearTimeout(timer))

async function copy() {
  try {
    await navigator.clipboard.writeText(props.text)
    message.value = 'Copied ✓'
  } catch {
    if (field.value) window.getSelection()?.selectAllChildren(field.value)
    message.value = 'Copy selected text'
  }
  clearTimeout(timer)
  timer = setTimeout(() => {
    message.value = ''
  }, 2500)
}
</script>

<template>
  <div class="value">
    <code :id="id" ref="field">{{ text }}</code>
    <button
      v-if="ready"
      class="pill"
      type="button"
      :aria-describedby="id"
      aria-live="polite"
      @click="copy"
    >
      {{ message || 'Copy' }}
    </button>
  </div>
</template>

<style scoped>
.value {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  padding: 0.65rem 0.8rem;
  background: var(--soft);
  margin-block: 0.6rem 1rem;
  border-radius: 0.8rem;
}
code {
  min-width: 0;
  user-select: all;
  font-size: 0.93rem;
}
button {
  margin-inline-start: auto;
  background: var(--paper);
  color: var(--accent);
  border-color: var(--border);
  padding: 0.55rem 0.85rem;
}
button:hover {
  background: var(--ink);
  color: var(--inverse);
}
@media (max-width: 36rem) {
  .value {
    margin-inline-start: -1.35rem;
  }
}
</style>
