<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import KeyFile from './keys/KeyFile.vue'
const props = withDefaults(
  defineProps<{ label: string; disabled?: boolean; placeholder?: string; id?: string }>(),
  { id: 'backup' },
)
const emit = defineEmits<{ input: []; submit: [] }>()
const mounted = ref(false)
const field = ref<HTMLInputElement | null>(null)
const picker = ref<InstanceType<typeof KeyFile> | null>(null)
let expiry: ReturnType<typeof setTimeout> | undefined
function clear() {
  clearTimeout(expiry)
  if (field.value) field.value.value = ''
  picker.value?.reset()
}
function edited() {
  clearTimeout(expiry)
  if (field.value?.value) expiry = setTimeout(clear, 120000)
  emit('input')
}
function submit(event: KeyboardEvent) {
  if (props.disabled || event.isComposing || event.repeat) return
  event.preventDefault()
  emit('submit')
}
// Keep the secret in the input until the caller consumes it.
function take() {
  const value = field.value?.value.trim() ?? ''
  clear()
  return value
}
function focus() {
  field.value?.focus()
}
defineExpose({ clear, take, focus })
onMounted(() => {
  window.addEventListener('pagehide', clear)
  clear()
  mounted.value = true
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', clear)
  clear()
})
</script>
<template>
  <label :for="id">{{ label }}</label>
  <input
    ref="field"
    :id="id"
    type="password"
    :placeholder="placeholder"
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    :disabled="!mounted"
    :readonly="disabled"
    @input="edited"
    @keydown.enter="submit"
  />
  <KeyFile ref="picker" :field="field" :disabled="!mounted || disabled" @input="edited" />
</template>
