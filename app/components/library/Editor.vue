<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { webLink } from '../../../src/client/bookmark-links'
import type { BookmarkItem, Draft, Overlay } from '../../../src/client/library/controller'
const { overlay } = defineProps<{ overlay: Overlay }>()
const { state, actions } = useLibrary()
const { kind, link, move, draft } = overlay
const item = overlay.item as BookmarkItem | undefined
const creating = !!link && !item
const missing = computed(() => item && item !== state.value.items.get(item.id))
const disabled = computed(
  () => state.value.busy || state.value.stale || missing.value || !!draft?.unconfirmed,
)
const form = ref<HTMLFormElement>()
const values = ref({
  url: draft?.url ?? item?.url ?? '',
  title: draft?.title ?? item?.savedTitle ?? '',
})
function inputOrder(): ('title' | 'url')[] {
  if (move) return []
  if (creating) return ['url', 'title']
  return link ? ['title', 'url'] : ['title']
}
const inputs = inputOrder()
const labels = {
  title: creating ? 'Title (optional)' : 'Title',
  url: 'URL',
}
const titleHint = computed(() =>
  creating
    ? webLink(values.value.url.trim())?.hostname || 'Uses the site name if blank'
    : undefined,
)
const error = ref<{ name: string; message: string }>()
const urlHint =
  'Enter a web address starting with https:// or http://, without a username or password.'
function invalid(name: string, message: string) {
  error.value = { name, message }
  void nextTick(() => {
    const field = form.value?.elements.namedItem(name)
    if (field instanceof HTMLElement) field.focus()
  })
}
function snapshot(): Draft {
  return {
    kind: kind!,
    item,
    move: !!move,
    unconfirmed: draft?.unconfirmed,
    title: inputs.includes('title') ? values.value.title : undefined,
    url: inputs.includes('url') ? values.value.url : undefined,
    parentId: new FormData(form.value!).get('parentId')?.toString(),
  }
}
function submit() {
  if (disabled.value || !form.value?.isConnected) return
  const next = snapshot()
  const fields: { title: string; url?: string } = { title: next.title?.trim() ?? '' }
  if (!move && link) {
    fields.url = next.url!.trim()
    const target = webLink(fields.url)
    if (!target) return invalid('url', urlHint)
    if (!item && !fields.title) fields.title = target.hostname
  }
  if (!move && !fields.title)
    return invalid('title', kind === 'folder' ? 'Enter a folder name.' : 'Enter a title.')
  const { parentId } = next
  if ((move || !item) && !parentId) {
    if (form.value.querySelector('select')?.options.length === 1)
      return invalid('filter', 'No folders found. Try another folder name.')
    return invalid('parentId', 'Choose a destination folder.')
  }
  void actions.value.reload(
    move
      ? { type: 'move', id: item!.id, parentId: parentId! }
      : item
        ? { type: 'edit', id: item.id, fields }
        : { type: 'add', fields, parentId: parentId! },
    next,
  )
}
</script>
<template>
  <form ref="form" novalidate @submit.prevent="submit" @input="error = undefined">
    <p v-if="draft" tabindex="-1" autofocus>
      {{
        missing
          ? 'This item is no longer available. Copy your changes before closing.'
          : state.status
      }}
      <small v-if="!missing && item && !state.stale"
        >Current: {{ item.title }}{{ item.link ? ` — ${item.url}` : '' }}</small
      >
    </p>
    <LibraryDestination
      v-if="move || !item"
      :moving="move ? item : undefined"
      :draft="draft"
      :error="error?.name"
      @clear="error = undefined"
    />
    <label v-for="field in inputs" :key="field">
      {{ labels[field] }}
      <input
        v-model="values[field]"
        :name="field"
        :type="field === 'url' ? 'url' : 'text'"
        :required="field === 'url' || !creating"
        :placeholder="field === 'url' ? 'https://example.com' : titleHint"
        :autofocus="field === inputs[0] && !draft"
        :autocapitalize="field === 'url' ? 'none' : undefined"
        :autocorrect="field === 'url' ? 'off' : undefined"
        autocomplete="off"
        spellcheck="false"
        enterkeyhint="done"
        :aria-invalid="error?.name === field || undefined"
        :aria-describedby="error?.name === field ? 'action-error' : undefined"
      />
    </label>
    <p v-if="error" class="danger" id="action-error" role="alert">{{ error.message }}</p>
    <button
      v-if="draft && state.stale"
      type="button"
      @click="actions.reload(undefined, snapshot())"
    >
      Refresh
    </button>
    <LibraryEditorActions :submit="move ? 'Move here' : 'Save'" :disabled="disabled" />
  </form>
</template>
<style scoped>
#library dialog form {
  display: contents;
}
#library dialog form p,
#library dialog #action-error {
  background: var(--panel);
  border-radius: 10px;
  padding: 10px 14px;
  font-size: 14px;
}
#library .bookmark-editor #action-error {
  margin-top: -6px;
  padding: 0;
  background: transparent;
  color: var(--error);
}
</style>
