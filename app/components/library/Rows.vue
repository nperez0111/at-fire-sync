<script setup lang="ts">
import { computed } from 'vue'
import { roots, path } from '../../../src/client/library/navigation'
const { state, actions, query, current, visible, canCreate } = useLibrary()
const atRoot = computed(() => state.value.folder === 'root' && !query.value)
const rows = computed(() =>
  visible.value.slice(0, state.value.limit).map((item) => {
    const parents = query.value || !current.value ? path(state.value.items, item.parentId) : []
    const parent = parents.at(-1)
    const location = parents.map((f) => f.title).join(' / ')
    const folder = item.kind === 'folder'
    const glyph = folder
      ? roots.has(item.id)
        ? item.id
        : 'folder'
      : item.bookmarklet
        ? 'code'
        : item.kind === 'separator'
          ? 'separator'
          : 'link'
    const isDefault = atRoot.value && canCreate.value && item.id === 'unfiled'
    return { item, folder, glyph, parent, location, isDefault }
  }),
)
</script>
<template>
  <LibraryEmpty v-if="!rows.length" />
  <div
    v-for="({ item, folder, glyph, parent, location, isDefault }, index) in rows"
    :key="item.id"
    class="bookmark-row item-row-divider"
    :class="{
      pending: state.pending === item.id,
      'folder-row': folder,
      'root-row': folder && roots.has(item.id),
      revealed: state.reveal === item.id,
    }"
    :aria-busy="state.pending === item.id || undefined"
    :tabindex="state.reveal === item.id ? -1 : undefined"
  >
    <div class="bookmark-body">
      <button
        v-if="folder"
        class="item-row"
        :title="`Open ${item.title}`"
        :aria-describedby="`folder-count-${index}${isDefault ? ' default-folder' : ''}`"
        @click="actions.go(item.id)"
      >
        <span class="badge" aria-hidden="true"><LibraryIcon :name="glyph" /></span>
        <span class="bookmark-title">
          {{ item.title }}
          <span v-if="isDefault" id="default-folder" aria-hidden="true">Default for new items</span>
        </span>
        <LibraryIcon class="folder-next" name="next" />
      </button>
      <a
        v-else-if="item.link"
        class="item-row"
        :title="item.title"
        :href="item.link.href"
        target="_blank"
        rel="noopener noreferrer"
        ><span class="bookmark-title">{{ item.title }}</span></a
      >
      <span v-else :title="item.title">
        <span class="badge" aria-hidden="true"><LibraryIcon :name="glyph" /></span>
        <span class="bookmark-title">{{ item.title }}</span>
      </span>
      <small
        ><span v-if="folder" :id="`folder-count-${index}`" class="folder-count">{{
          `${item.children?.length ?? 0} ${item.children?.length === 1 ? 'item' : 'items'}`
        }}</span
        ><span v-else-if="item.detail" :title="item.detail">{{ item.detail }}</span>
        <span v-if="parent" class="crumbs"
          ><LibraryCommand
            glyph="folder"
            :title="location"
            :aria-label="`Show in ${location}`"
            @click="actions.go(parent.id, item.id)"
            >{{
              roots.has(parent.id) ? parent.title.replace(/ *Bookmarks */u, '') : parent.title
            }}</LibraryCommand
          ></span
        ></small
      >
    </div>
    <LibraryCommand
      v-if="
        !state.preview &&
        !roots.has(item.id) &&
        ((!state.busy && !state.stale) || item.kind !== 'separator' || query || !current)
      "
      class="more"
      glyph="more"
      :label="`Actions for ${item.title}`"
      :title="`Actions for ${item.title}`"
      :aria-haspopup="state.compact ? 'dialog' : undefined"
      :aria-expanded="state.overlay?.item === item && !!state.overlay.trigger"
      @click="actions.popup($event.currentTarget, item.title, { item })"
    />
  </div>
  <button v-if="visible.length > state.limit" class="load-more" @click="actions.more()">
    Show more
  </button>
</template>
