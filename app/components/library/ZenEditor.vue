<script setup lang="ts">
import LibraryZenProgress from './ZenProgress.vue'
import LibraryZenSetup from './ZenSetup.vue'
import { computed, ref, watch } from 'vue'
import { webLink } from '../../../src/client/bookmark-links'
import type { Overlay } from '../../../src/client/library/controller'
const { overlay } = defineProps<{ overlay: Overlay }>()
const { state, actions } = useLibrary()
const { type, from, canEdit } = overlay
const item = overlay.item!
const saving = type === 'saveTab'
const moving = from !== undefined
const choices = computed(() => state.value.zen?.destinations.filter((d) => d.id !== from) ?? [])
const waiting = computed(() => {
  const { loadingFolders, folderError, zen } = state.value
  return saving ? loadingFolders || folderError : !zen || zen.unreadable || !choices.value.length
})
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
      fromZen: true,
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
  <template v-if="waiting">
    <p v-if="saving" role="status">{{ state.folderError || 'Loading bookmark folders…' }}</p>
    <LibraryZenProgress v-else-if="!state.zen && !state.zenError" />
    <LibraryZenSetup
      v-else-if="state.zen && !state.zen.unreadable && !state.zen.spaces.length"
      :missing="state.zen.missing"
    />
    <p v-else-if="state.zen?.unreadable">
      Some Zen records couldn’t be read. Refresh before editing tabs.
    </p>
    <p v-else>{{ state.zenError || 'No writable spaces. Sync Zen and refresh.' }}</p>
    <LibraryEditorActions>
      <button
        v-if="saving ? state.folderError : state.zenError || state.zen"
        @click="saving ? actions.loadDestinations() : actions.loadSpaces()"
      >
        Try again
      </button>
    </LibraryEditorActions>
  </template>
  <form v-else @submit.prevent="submit">
    <p>{{ item.title || item.label || item.url }}</p>
    <LibraryDestination v-if="saving" />
    <label v-else>
      Zen space or folder
      <select v-model="selected" required name="parentId">
        <option v-for="d in choices" :key="d.id" :value="d.id">{{ d.label }}</option>
      </select>
    </label>
    <label v-if="!moving && (!saving || canEdit)" class="zen-remove">
      <input v-model="remove" type="checkbox" name="remove" />
      {{
        saving
          ? 'Close tab on synced devices after saving'
          : 'Remove bookmark from Firefox after pinning'
      }}
    </label>
    <LibraryEditorActions
      :submit="saving ? 'Save' : moving ? 'Move tab' : 'Pin tab'"
      :disabled="state.busy"
    />
  </form>
</template>
<style scoped>
#library dialog form {
  display: contents;
}
#library dialog form p {
  background: var(--panel);
  border-radius: 10px;
  padding: 10px 14px;
  font-size: 14px;
}
#library dialog label.zen-remove {
  display: flex;
  align-items: center;
  gap: 10px;
  font-weight: 500;
  cursor: pointer;
}
#library dialog .zen-remove input {
  width: 18px;
  height: 18px;
  min-height: 18px;
  flex: none;
  margin: 0;
  accent-color: var(--accent);
}
</style>
