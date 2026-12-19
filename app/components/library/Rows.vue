<script setup lang="ts">
import { computed } from 'vue'
import { roots, path } from '../../../src/client/library/navigation'
const { state, actions, query, current, visible } = useLibrary()
const rows = computed(() =>
  visible.value.slice(0, state.value.limit).map((item) => {
    const parents = query.value || !current.value ? path(state.value.items, item.parentId) : []
    const parent = parents.at(-1)
    const location = parents.map((f) => f.title).join(' / ')
    const folder = item.kind === 'folder'
    const glyph = folder
      ? 'folder'
      : item.bookmarklet
        ? 'code'
        : item.kind === 'separator'
          ? 'separator'
          : 'link'
    return { item, folder, glyph, parent, location }
  }),
)
</script>
<template>
  <LibraryEmpty v-if="!rows.length" />
  <div
    v-for="{ item, folder, glyph, parent, location } in rows"
    :key="item.id"
    class="bookmark-row"
    :class="{
      pending: state.pending === item.id,
      'folder-row': folder,
      revealed: state.reveal === item.id,
    }"
    :aria-busy="state.pending === item.id || undefined"
    :tabindex="state.reveal === item.id ? -1 : undefined"
    @click="folder && !($event.target as Element).closest('button') && actions.go(item.id)"
  >
    <span v-if="!item.link" class="badge" aria-hidden="true"><LibraryIcon :name="glyph" /></span>
    <div class="bookmark-body">
      <button v-if="folder" :title="item.title" @click="actions.go(item.id)">
        {{ item.title }}
      </button>
      <a
        v-else-if="item.link"
        :title="item.title"
        :href="item.link.href"
        target="_blank"
        rel="noopener noreferrer"
        >{{ item.title }}</a
      >
      <span v-else :title="item.title">{{ item.title }}</span>
      <small
        ><span v-if="folder"
          >{{ item.children?.length }} {{ item.children?.length === 1 ? 'item' : 'items' }}</span
        ><span v-else-if="item.detail">{{ item.detail }}</span>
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
        !roots.has(item.id) &&
        ((!state.busy && !state.stale) || item.kind !== 'separator' || query || !current)
      "
      class="more"
      glyph="more"
      :label="`Actions for ${item.title}`"
      :aria-expanded="state.overlay?.item === item && !!state.overlay.trigger"
      @click="actions.popup($event.currentTarget, item.title, { item })"
    />
  </div>
  <button v-if="visible.length > state.limit" class="load-more" @click="actions.more()">
    Show more
  </button>
</template>
