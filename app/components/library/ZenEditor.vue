<script setup lang="ts">
import LibraryZenProgress from './ZenProgress.vue'
import { computed, ref, watch } from 'vue'
import { webLink } from '../../../src/client/bookmark-links'
import type { Overlay } from '../../../src/client/library/controller'
const { overlay } = defineProps<{ overlay: Overlay }>()
const { state, actions } = useLibrary()
const { type, from, canEdit } = overlay
const item = overlay.item!
const saving = type === 'saveTab',
  moving = from !== undefined
const choices = computed(() => state.value.zen?.destinations.filter((d) => d.id !== from) ?? [])
const selected = ref<string>()
watch(
  choices,
  (destinations) => {
    // The editor can open before the first Zen snapshot arrives.
    if (destinations.some((d) => d.id === selected.value)) return
    selected.value = destinations.find((d) => d.id === state.value.zenId)?.id ?? destinations[0]?.id
  },
  { immediate: true },
)
const remove = ref(false)
function submit(event: Event) {
  const form = event.currentTarget as HTMLFormElement
  if (state.value.busy || !form.isConnected) return
  const parent = new FormData(form).get('parentId')?.toString()
  if (!parent) return
  if (saving)
    return actions.value.reload({
      type: 'add',
      parentId: parent,
      fields: { title: item.label || webLink(item.url!)!.hostname, url: item.url },
      closeTab: remove.value ? item.id : undefined,
    })
  if (moving) return actions.value.saveZen({ type: 'move', id: item.id, parent })
  return actions.value.saveZen(
    { type: 'add', parent, title: item.title!, url: item.url! },
    remove.value ? item.id : undefined,
  )
}
</script>
<template>
  <template v-if="!saving && (!state.zen || state.zen.unreadable || !choices.length)">
    <LibraryZenProgress v-if="!state.zen && !state.zenError" />
    <p v-else>{{ state.zenError || 'No writable spaces. Sync Zen and refresh.' }}</p>
    <div class="editor-actions"><button @click="actions.close()">Cancel</button></div>
  </template>
  <form v-else @submit.prevent="submit">
    <p>{{ item.title || item.label || item.url }}</p>
    <LibraryDestination v-if="saving" />
    <label v-else
      >Zen space or folder<select v-model="selected" required name="parentId">
        <option v-for="d in choices" :key="d.id" :value="d.id">{{ d.label }}</option>
      </select></label
    >
    <label v-if="!moving && (!saving || canEdit)" class="zen-remove"
      ><input v-model="remove" type="checkbox" name="remove" />{{
        saving
          ? 'Close tab on synced devices after saving'
          : 'Remove bookmark from Firefox after pinning'
      }}</label
    >
    <div class="editor-actions">
      <button type="button" @click="actions.close()">Cancel</button
      ><button type="submit" class="primary" :disabled="state.busy">
        {{ saving ? 'Save' : moving ? 'Move tab' : 'Pin tab' }}
      </button>
    </div>
  </form>
</template>
