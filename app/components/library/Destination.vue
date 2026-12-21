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
const { state, live } = useLibrary()
const filter = ref<HTMLInputElement>()
const picker = ref<HTMLSelectElement>()
function label(folders: BookmarkItem[]) {
  return folders.map((f) => f.title).join(' / ')
}
const choices = computed(() => {
  const { items } = state.value
  const folders = []
  for (const { id, kind } of items.values()) {
    if (kind !== 'folder' || id === moving?.parentId) continue
    const parents = path(items, id)
    if (moving && parents.includes(moving)) continue
    folders.push({ id, text: label(parents), nested: parents.length > 1 })
  }
  return folders.sort((a, b) => a.text.localeCompare(b.text))
})
function defaultFolder() {
  const { items, folder } = state.value
  if (moving) return ''
  if (folder && items.has(folder)) return folder
  return items.has('unfiled') ? 'unfiled' : choices.value[0]?.id
}
const selected = ref(draft?.parentId ?? defaultFolder())
const finding = ref(!!moving || !choices.value.length)
const value = ref('')
const query = computed(() => value.value.trim().toLowerCase())
const matches = computed(() =>
  choices.value.filter((x) => x.text.toLowerCase().includes(query.value)),
)
const destination = computed(
  () =>
    matches.value.find((x) => x.id === selected.value) ??
    (query.value && matches.value.length === 1 ? matches.value[0] : undefined),
)
const nestedPath = computed(() =>
  !state.value.zenOnly && !live.value && destination.value?.nested ? destination.value.text : '',
)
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
  <small v-if="moving">From: {{ label(path(state.items, moving.parentId)) }}</small>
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
        :value="destination?.id ?? ''"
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
<style scoped>
#library .editor-destination {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
}

#library .editor-destination button {
  grid-area: 1 / 2;
  margin-left: 8px;
  width: 44px;
  padding: 0;
  justify-content: center;
  color: var(--muted);
}
#library .editor-destination label {
  min-width: 0;
}
#library #folder-path {
  margin-top: -6px;
  overflow-wrap: anywhere;
}
</style>
