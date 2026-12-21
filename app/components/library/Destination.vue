<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { path } from '../../../src/client/library/navigation'
import type { BookmarkItem, Draft } from '../../../src/client/library/controller'
const { moving, draft, error } = defineProps<{
  moving?: BookmarkItem
  draft?: Draft
  error?: string
}>()
const emit = defineEmits<{ clear: [] }>()
const { state } = useLibrary()
const filter = ref<HTMLInputElement>()
const picker = ref<HTMLSelectElement>()
const label = (id?: string) =>
  path(state.value.items, id)
    .map((f) => f.title)
    .join(' / ')
const choices = computed(() =>
  [...state.value.items.values()]
    .filter(
      (x) =>
        x.kind === 'folder' &&
        (!moving || (x.id !== moving.parentId && !path(state.value.items, x.id).includes(moving))),
    )
    .map((x) => ({ id: x.id, text: label(x.id) }))
    .sort((a, b) => a.text.localeCompare(b.text)),
)
const { items, folder } = state.value
const selected = ref(
  draft?.parentId ??
    (moving
      ? ''
      : folder && items.has(folder)
        ? folder
        : items.has('unfiled')
          ? 'unfiled'
          : choices.value[0]?.id),
)
const finding = ref(!!moving || !choices.value.length)
const value = ref('')
const query = computed(() => value.value.trim().toLowerCase())
const matches = computed(() =>
  choices.value.filter((x) => x.text.toLowerCase().includes(query.value)),
)
const destination = computed(() =>
  matches.value.some((x) => x.id === selected.value)
    ? selected.value
    : query.value && matches.value.length === 1
      ? matches.value[0].id
      : '',
)
const nestedPath = computed(() => {
  if (state.value.zenOnly || state.value.folder === 'live') return ''
  const folders = path(state.value.items, destination.value)
  return folders.length > 1 ? folders.map((f) => f.title).join(' / ') : ''
})
function keys(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape' && value.value) {
    event.preventDefault()
    value.value = ''
    emit('clear')
  } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
    event.preventDefault()
    picker.value?.focus()
  }
}
async function find() {
  finding.value = true
  await nextTick()
  filter.value?.focus()
}
</script>
<template>
  <small v-if="moving">From: {{ label(moving.parentId) }}</small>
  <label :hidden="!finding"
    >Find a folder<input
      ref="filter"
      v-model="value"
      name="filter"
      type="search"
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="next"
      placeholder="Search by name or path"
      :autofocus="!!moving && !draft"
      :aria-invalid="error === 'filter' || undefined"
      :aria-describedby="error === 'filter' ? 'action-error' : undefined"
      @input="emit('clear')"
      @keydown="keys"
  /></label>
  <div class="editor-destination">
    <label
      >Folder<select
        ref="picker"
        required
        name="parentId"
        :value="destination"
        :aria-invalid="error === 'parentId' || undefined"
        :aria-describedby="
          error === 'parentId' ? 'action-error' : nestedPath ? 'folder-path' : undefined
        "
        @change="
          selected = ($event.target as HTMLSelectElement).value;
          emit('clear')
        "
      >
        <option value="">
          {{
            matches.length
              ? 'Choose a folder'
              : query
                ? 'No matching folders'
                : 'No available folders'
          }}
        </option>
        <option v-for="x in matches" :key="x.id" :value="x.id">{{ x.text }}</option>
      </select></label
    >
    <LibraryCommand
      v-if="!finding"
      glyph="search"
      label="Find a folder"
      title="Find a folder"
      @click="find"
    />
  </div>
  <small v-if="nestedPath" id="folder-path">{{ nestedPath }}</small>
</template>
