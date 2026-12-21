<script setup lang="ts">
import { computed } from 'vue'
import { roots, path } from '../../../src/client/library/navigation'
import type { BookmarkItem } from '../../../src/client/library/controller'
const { state, actions, query, current, visible, canCreate } = useLibrary()
const atRoot = computed(() => state.value.folder === 'root' && !query.value)
function glyph(item: BookmarkItem) {
  if (item.kind === 'folder') return roots.has(item.id) ? item.id : 'folder'
  if (item.bookmarklet) return 'code'
  return item.kind === 'separator' ? 'separator' : 'link'
}
const rows = computed(() => {
  const { items, limit, busy, stale } = state.value
  const showLocation = !!query.value || !current.value
  const canActOnSeparator = showLocation || (!busy && !stale)
  return visible.value.slice(0, limit).map((item, index) => {
    const parents = showLocation ? path(items, item.parentId) : []
    const parent = parents.at(-1)
    const location = parents.map((f) => f.title).join(' / ')
    const folder = item.kind === 'folder'
    const isDefault = atRoot.value && canCreate.value && item.id === 'unfiled'
    const count = item.children?.length ?? 0
    const countId = `folder-count-${index}`
    const showActions = !roots.has(item.id) && (item.kind !== 'separator' || canActOnSeparator)
    return { item, folder, count, countId, parent, location, isDefault, showActions }
  })
})
</script>
<template>
  <LibraryEmpty v-if="!rows.length" />
  <div
    v-for="{ item, folder, count, countId, parent, location, isDefault, showActions } in rows"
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
        :aria-describedby="isDefault ? `${countId} default-folder` : countId"
        @click="actions.go(item.id)"
      >
        <span class="badge" aria-hidden="true"><LibraryIcon :name="glyph(item)" /></span>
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
      >
        <span class="bookmark-title">{{ item.title }}</span>
      </a>
      <span v-else :title="item.title">
        <span class="badge" aria-hidden="true"><LibraryIcon :name="glyph(item)" /></span>
        <span class="bookmark-title">{{ item.title }}</span>
      </span>
      <small>
        <span v-if="folder" :id="countId" class="folder-count">
          {{ count }} {{ count === 1 ? 'item' : 'items' }}
        </span>
        <span v-else-if="item.detail" :title="item.detail">{{ item.detail }}</span>
        <span v-if="parent" class="crumbs">
          <LibraryCommand
            glyph="folder"
            :title="location"
            :aria-label="`Show in ${location}`"
            @click="actions.go(parent.id, item.id)"
          >
            {{ roots.has(parent.id) ? parent.title.replace(/ *Bookmarks */u, '') : parent.title }}
          </LibraryCommand>
        </span>
      </small>
    </div>
    <LibraryItemActions v-if="showActions" class="more" :item="item" :title="item.title" />
  </div>
  <button v-if="visible.length > state.limit" class="load-more" @click="actions.more()">
    Show more
  </button>
</template>
<style scoped>
#library .bookmark-row,
#library .bookmark-body small {
  display: flex;
  align-items: center;
  gap: 12px;
}
#library .bookmark-title,
#library .bookmark-body small > span:first-child {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
#library .more[aria-expanded='true'] {
  background: var(--selection);
  color: var(--accent);
  font-weight: 650;
}
#library #default-folder {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 6px;
  background: var(--soft);
  color: var(--accent);
  font: 550 13px/1.4 var(--sans);
  letter-spacing: normal;
}
#library .bookmark-row {
  gap: 4px;
  border-radius: 10px;
}
#library .bookmark-row:has(:focus-visible, [aria-expanded='true']) {
  background: var(--selection);
}
@media (hover: hover) {
  #library .bookmark-row:has(.item-row, .more):hover {
    background: var(--selection);
  }
}
#library .bookmark-row .more:is(:hover, :focus-visible, [aria-expanded='true']) {
  background: var(--field);
  color: var(--accent);
}
#library #rows .revealed:not(.pending) {
  background: var(--selection);
  box-shadow: inset 3px 0 var(--accent);
}
#library #rows .pending {
  box-shadow: inset 3px 0 #ff985c;
}
#library #rows .pending,
#library #rows .revealed {
  border-radius: 6px;
}
@media (prefers-reduced-motion: no-preference) {
  #library #rows .revealed:not(.pending) {
    animation: row-reveal 450ms var(--motion-ease);
  }
}
@keyframes row-reveal {
  from {
    background-color: color-mix(in srgb, var(--accent) 18%, var(--selection));
  }
}
#library .bookmark-body {
  --badge: 0px;
  --next: 0px;
  --middle: minmax(0, 1fr);
  --lines: 1fr 1fr;
  flex: 1;
  min-width: 0;
  line-height: 1.4;
}
#library .bookmark-body:has(.badge) {
  --badge: 31px;
}
#library .folder-row .bookmark-body {
  --next: 25px;
}
/* Span the metadata as well as the title, leaving the location button a sibling. */
#library .bookmark-body,
#library .bookmark-body > :first-child {
  display: grid;
  grid-template-columns: calc(10px + var(--badge)) var(--middle) calc(10px + var(--next));
  grid-template-rows: var(--lines);
}
#library .bookmark-body > :first-child {
  grid-area: 1 / 1 / -1 / -1;
  align-items: center;
  width: 100%;
  min-width: 0;
  min-height: 54px;
  padding: 0;
  text-align: start;
  font: inherit;
}
#library .bookmark-title {
  grid-area: 1 / 2;
  align-self: end;
  font-size: 16px;
  font-weight: 550;
  letter-spacing: -0.015em;
}
#library .bookmark-body small {
  grid-area: 2 / 2;
  align-self: start;
  pointer-events: none;
  min-width: 0;
  gap: 0;
  font-size: 13px;
  line-height: 19px;
  margin-top: 1px;
}
#library .bookmark-body .crumbs {
  max-width: 100%;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  font-size: 13px;
}
#library .bookmark-body .crumbs button {
  pointer-events: auto;
  font-size: 13px;
  font-weight: 460;
  min-width: 0;
  max-width: 100%;
  text-align: center;
  gap: 6px;
  min-height: 24px;
  padding: 3px 6px;
}
#library .bookmark-body .crumbs :deep(svg) {
  width: 15px;
  height: 15px;
}
@container (min-width: 640px) {
  #library .bookmark-body:has(.crumbs) {
    --middle: minmax(0, 1fr) clamp(150px, 26%, 240px);
  }
  #library .bookmark-body small:has(.crumbs) {
    display: contents;
  }
  #library .bookmark-body small > .crumbs {
    grid-column: 3;
    grid-row: 1 / 3;
    justify-self: start;
    align-self: center;
    padding-left: 8px;
  }
  #library .bookmark-body small > span:first-child:not(.crumbs) {
    grid-area: 2 / 2;
  }
}
@container (min-width: 760px) {
  #library .bookmark-row .bookmark-body {
    --middle: minmax(0, 1fr) 29%;
    --lines: auto;
  }
  #library .bookmark-row .bookmark-body:has(.crumbs) {
    --middle: minmax(0, 1fr) 29% 23%;
  }
  #library .bookmark-title {
    align-self: center;
  }
  #library .bookmark-body small {
    display: contents;
  }
  #library .bookmark-body small > .crumbs {
    grid-area: 1 / 4;
  }
  #library .bookmark-body small > span:first-child:not(.crumbs) {
    grid-area: 1 / 3;
    align-self: center;
    padding-inline: 12px;
    color: var(--muted);
    font-size: 14px;
  }
}
@container (min-width: 640px) {
  #library .folder-row .bookmark-body {
    --middle: minmax(0, 1fr) 8rem;
    --lines: auto;
  }
  #library .folder-row .bookmark-body:has(.crumbs) {
    --middle: minmax(0, 1fr) 23% 8rem;
  }
  #library .folder-row .bookmark-title {
    align-self: center;
  }
  #library .folder-row small {
    display: contents;
    font-variant-numeric: tabular-nums;
  }
  #library .folder-row .bookmark-body small > .crumbs {
    grid-area: 1 / 3;
  }
  #library .folder-row small > span:first-child:not(.crumbs) {
    grid-area: 1 / -3;
    align-self: center;
    text-align: end;
    padding-inline: 12px;
  }
}
@container (width < 640px) {
  #library .bookmark-body:has(.crumbs) {
    --lines: 1fr 40px;
  }
  #library .bookmark-body:has(.crumbs) > :first-child {
    min-height: 70px;
  }
  #library .bookmark-body .crumbs {
    flex-shrink: 0;
    max-width: 55%;
    margin-left: 4px;
  }
  #library .bookmark-body .crumbs button {
    padding: 2px 6px;
    min-height: 40px;
    gap: 4px;
  }
  #library .bookmark-body small > span:first-child:not(.crumbs) {
    flex-shrink: 2;
    min-width: 0;
  }
}
#library .root-row .bookmark-body {
  --middle: minmax(0, 1fr) max-content;
  --lines: auto;
}
#library .root-row .bookmark-body > button {
  grid-template-columns: subgrid;
  min-height: 60px;
  padding-block: 8px;
}
#library .root-row .bookmark-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 12px;
  align-self: center;
  white-space: normal;
  overflow-wrap: anywhere;
  font-weight: 600;
}
#library .root-row .bookmark-body small {
  display: contents;
}
#library .root-row .bookmark-body small > span.folder-count {
  grid-area: 1 / 3;
  align-self: center;
  background: var(--folder-surface, var(--panel));
  font: 550 13px/1.5 var(--sans);
  font-variant-numeric: tabular-nums;
  border-radius: 12px;
  padding: 2px 9px;
  margin-left: 6px;
  text-align: center;
}
@container (min-width: 480px) {
  #library .root-row .bookmark-body small > .folder-count {
    min-width: 5rem;
  }
}
#library .root-row .folder-next {
  justify-self: center;
  margin: 0;
  width: 16px;
  height: 16px;
}
#library .folder-row .bookmark-body:has(> button:is(:focus-visible, :active)) {
  --folder-highlight: var(--accent);
  --folder-surface: var(--field);
  --folder-step: 3px;
}
@media (hover: hover) {
  #library .folder-row .bookmark-body:has(> button:hover) {
    --folder-highlight: var(--accent);
    --folder-surface: var(--field);
    --folder-step: 3px;
  }
}
#library .folder-row .bookmark-body small > span.folder-count {
  color: var(--folder-highlight, var(--muted));
}
@container (width < 480px) {
  #library .root-row .bookmark-body small > span.folder-count {
    padding-inline: 6px;
  }
  #library .root-row .bookmark-body {
    --badge: 30px;
    --next: 20px;
  }
}
#library .more :deep(svg) {
  width: 22px;
  height: 22px;
  stroke-width: 2.5;
}
#library .badge {
  grid-area: 1 / 1 / -1 / 2;
  justify-self: center;
  display: grid;
  place-items: center;
  color: var(--muted);
}
#library .folder-row .badge {
  color: var(--accent);
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--folder-surface, transparent);
}
#library .folder-row button:active .badge {
  background: var(--accent);
  color: var(--paper);
}
#library .folder-next {
  grid-area: 1 / -2 / -1 / -1;
  margin-left: 6px;
  color: var(--folder-highlight, var(--muted));
}
@media (prefers-reduced-motion: no-preference) {
  #library .bookmark-row,
  #library .folder-count,
  #library .folder-next,
  #library .folder-row .badge {
    transition:
      background-color 140ms var(--motion-ease),
      color 140ms var(--motion-ease),
      transform 160ms var(--motion-ease);
  }
  #library .folder-next {
    transform: translateX(var(--folder-step, 0));
  }
  #library .folder-row button:active .badge {
    transform: scale(0.92);
  }
}
#library .badge svg {
  width: 21px;
  height: 21px;
}
#library .load-more {
  margin: 16px auto;
  display: block;
}
@media (max-width: 780px) {
  #library .bookmark-body > :first-child {
    min-height: 68px;
  }
}
</style>
