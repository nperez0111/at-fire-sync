<script setup lang="ts">
import { computed } from 'vue'
import { roots } from '../../../src/client/library/navigation'
const { state, actions, query, current, canCreate } = useLibrary()
const builtIn = computed(() => current.value && roots.has(current.value.id))
const incomplete = computed(
  () => state.value.stale || current.value?.children?.some((id) => !state.value.items.has(id)),
)
function restoreFolders() {
  actions.value.restore()
  actions.value.go('root')
}
</script>
<template>
  <LibraryEmptyState :illustration="incomplete ? undefined : 'bookmarks'">
    <template v-if="incomplete">
      <h3>Library incomplete</h3>
      <p>Some bookmarks couldn’t be loaded. Refresh before editing.</p>
      <button :disabled="state.busy" @click="actions.reload()">Try again</button>
    </template>
    <template v-else-if="query">
      <h3>No matching bookmarks</h3>
      <p>Try a different title or URL.</p>
      <button @click="actions.clearSearch('empty')">Clear search</button>
    </template>
    <template v-else-if="state.folder === 'root' && state.hiddenRoots.size">
      <h3>All folders are hidden</h3>
      <p>These folders are still in Firefox. You’ve hidden them in this tab.</p>
      <button @click="restoreFolders">Show hidden folders</button>
    </template>
    <template v-else-if="state.folder === 'recent'">
      <h3>Nothing recent yet</h3>
      <p>Only bookmarks with a date added appear here. Choose All to see every bookmark.</p>
      <button v-if="state.demo" @click="actions.go()">All bookmarks</button>
    </template>
    <h3 v-else-if="state.preview">No cached bookmarks here</h3>
    <template v-else-if="!canCreate && !state.demo">
      <h3>Waiting for Firefox</h3>
      <p>Enable Bookmarks in Firefox Sync settings, then choose Sync Now.</p>
      <button class="primary" :disabled="state.busy" @click="actions.reload()">
        Refresh bookmarks
      </button>
    </template>
    <template v-else-if="canCreate">
      <h3>{{ current ? 'This folder is empty' : 'Save your first bookmark' }}</h3>
      <p v-if="state.demo">Changes to sample bookmarks last until you reload.</p>
      <p v-else>Links you save here sync to your other devices.</p>
      <div class="empty-actions">
        <LibraryCommand
          glyph="add"
          class="primary"
          :disabled="state.busy"
          @click="actions.editor('bookmark')"
          >Add bookmark</LibraryCommand
        ><LibraryCommand glyph="folder" :disabled="state.busy" @click="actions.editor('folder')"
          >New folder</LibraryCommand
        >
      </div>
      <template v-if="builtIn && current">
        <button class="hide-root" @click="actions.hide(current.id)">Hide folder in this tab</button>
        <small>
          Choose “Show hidden folders” in
          {{ state.demo ? (state.compact ? 'the Folders menu' : 'the sidebar') : 'Folder tree' }}
          to restore it.
        </small>
      </template>
    </template>
    <template v-else>
      <h3>No sample folders</h3>
      <p>Reload the demo to restore the sample bookmarks.</p>
    </template>
  </LibraryEmptyState>
</template>
<style scoped>
#library .hide-root {
  color: var(--muted);
  font-size: 14px;
  margin-top: 12px;
  border: none;
  background: transparent;
  font-weight: 500;
}
#library .hide-root + small {
  max-width: 42ch;
  margin-top: -6px;
  font-size: 13px;
  text-wrap: balance;
}
.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 6px;
}
.empty-actions button {
  justify-content: center;
}
@container (width < 380px) {
  .empty-actions {
    display: grid;
    width: min(100%, 240px);
  }
}
</style>
