<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { destinations, handoff, webLink } from '../../../src/client/bookmark-links'
import type { BookmarkItem, Draft, Overlay } from '../../../src/client/library/controller'
const { overlay } = defineProps<{ overlay: Overlay }>()
const { state, actions } = useLibrary()
const { kind, link, move, draft } = overlay
const item = overlay.item as BookmarkItem | undefined
const sharing = overlay.type === 'share'
const creating = !!link && !item
const missing = computed(() => item && item !== state.value.items.get(item.id))
const disabled = computed(
  () => state.value.busy || state.value.stale || missing.value || !!draft?.unconfirmed,
)
const form = ref<HTMLFormElement>()
const url = ref(draft?.url ?? item?.url ?? '')
const title = ref(draft?.title ?? item?.savedTitle ?? '')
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
  const fields = new FormData(form.value!)
  return {
    kind: kind!,
    item,
    move: !!move,
    unconfirmed: draft?.unconfirmed,
    title: fields.has('title') ? title.value : undefined,
    url: fields.has('url') ? url.value : undefined,
    parentId: fields.get('parentId')?.toString(),
  }
}
function submit() {
  if (sharing || disabled.value || !form.value?.isConnected) return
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
function share(name: keyof typeof destinations) {
  const target = url.value.trim()
  if (!webLink(target)) return invalid('url', urlHint)
  window.open(handoff(name, target), '_blank', 'noopener,noreferrer,width=600,height=700')
  actions.value.close()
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
    <template v-if="!move">
      <template v-for="field in creating ? ['url', 'title'] : ['title', 'url']" :key="field">
        <label v-if="field === 'url' && (link || sharing)"
          >{{ sharing ? 'URL to send' : 'URL'
          }}<input
            v-model="url"
            name="url"
            type="url"
            required
            autocomplete="off"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="done"
            placeholder="https://example.com"
            :autofocus="creating && !draft"
            :aria-invalid="error?.name === 'url' || undefined"
            :aria-describedby="error?.name === 'url' ? 'action-error' : undefined"
        /></label>
        <label v-if="field === 'title' && !sharing"
          >{{ creating ? 'Title (optional)' : 'Title'
          }}<input
            v-model="title"
            type="text"
            name="title"
            autocomplete="off"
            spellcheck="false"
            enterkeyhint="done"
            :required="!creating"
            :placeholder="
              creating ? webLink(url.trim())?.hostname || 'Uses the site name if blank' : undefined
            "
            :autofocus="!creating && !draft"
            :aria-invalid="error?.name === 'title' || undefined"
            :aria-describedby="error?.name === 'title' ? 'action-error' : undefined"
        /></label>
      </template>
    </template>
    <LibraryDestination
      v-if="move || !item"
      :moving="move ? item : undefined"
      :draft="draft"
      :error="error?.name"
      @clear="error = undefined"
    />
    <p v-if="error" class="danger" id="action-error" role="alert">{{ error.message }}</p>
    <template v-if="sharing"
      ><small>Only this URL goes to the service you choose. Finish sharing there.</small>
      <button v-for="(_, name) in destinations" :key="name" type="button" @click="share(name)">
        Continue to {{ name }} ↗
      </button>
      <button type="button" @click="actions.close()">Cancel</button></template
    >
    <template v-else>
      <button
        v-if="draft && state.stale"
        type="button"
        @click="actions.reload(undefined, snapshot())"
      >
        Refresh
      </button>
      <div class="editor-actions">
        <button type="button" @click="actions.close()">Cancel</button
        ><button class="primary" type="submit" :disabled="disabled">
          {{ move ? 'Move here' : 'Save' }}
        </button>
      </div>
    </template>
  </form>
</template>
