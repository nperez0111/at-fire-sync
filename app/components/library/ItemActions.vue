<script setup lang="ts">
import type { Item } from '../../../src/client/library/controller'
import { computed } from 'vue'

const props = defineProps<{
  item: Item
  title: string
  folder?: boolean
  tab?: { parent: string; canEdit: boolean }
}>()
const { state, actions } = useLibrary()
const label = computed(() => (props.folder ? 'Folder actions' : `Actions for ${props.title}`))
</script>
<template>
  <LibraryCommand
    v-if="!state.preview"
    glyph="more"
    :label="label"
    :title="label"
    :aria-haspopup="state.compact ? 'dialog' : undefined"
    :aria-expanded="state.overlay?.item === item && !!state.overlay.trigger"
    @click="
      actions.popup($event.currentTarget, title, tab ? { item, tab: true, ...tab } : { item })
    "
  />
</template>
