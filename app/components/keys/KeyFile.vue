<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { keyReader } from '../../../src/client/key-file.ts'

const props = defineProps<{
  field: HTMLInputElement | null
  disabled?: boolean
  getGenerated?: () => string | undefined
}>()
const emit = defineEmits<{ input: [] }>()
const message = ref('')
const reader = keyReader((text) => {
  message.value = text
})
watch(
  () => props.field,
  (field, previous) => {
    previous?.removeEventListener('input', reader.reset)
    reader.reset()
    field?.addEventListener('input', reader.reset)
  },
  { immediate: true },
)
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) reader.reset()
  },
)
onMounted(() => window.addEventListener('pagehide', reader.reset))
onBeforeUnmount(() => {
  reader.cancel()
  props.field?.removeEventListener('input', reader.reset)
  window.removeEventListener('pagehide', reader.reset)
})
defineExpose({ reset: reader.reset })

function choose(event: Event) {
  const picker = event.currentTarget as HTMLInputElement
  const file = picker.files?.[0]
  picker.value = ''
  const { field, getGenerated } = props
  if (!file || !field || props.disabled || field.readOnly) return
  if (getGenerated) {
    const disclosure = picker.closest('details')
    if (disclosure) disclosure.open = true
    emit('input')
  }
  void reader.choose(
    file,
    (value) => {
      if (field !== props.field || field.readOnly || picker.disabled) return false
      field.value = value
      emit('input')
    },
    getGenerated,
  )
}
</script>
<template>
  <component :is="getGenerated ? 'details' : 'div'">
    <summary v-if="getGenerated">Check your downloaded file (optional)</summary>
    <label for="key-file">{{
      getGenerated ? 'Choose your downloaded .txt file' : 'Or choose your saved .txt file'
    }}</label>
    <input
      type="file"
      id="key-file"
      accept=".txt"
      aria-describedby="key-file-help"
      :disabled="disabled"
      @change="choose"
    />
    <small id="key-file-help"
      >{{ getGenerated ? 'This only compares the file with your new key. ' : '' }}The file stays on
      this device.</small
    >
    <p role="status" id="key-file-result">{{ message }}</p>
  </component>
</template>
