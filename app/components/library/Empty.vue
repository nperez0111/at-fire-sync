<script setup lang="ts">
import { computed } from 'vue'
import { roots } from '../../../src/client/library/navigation'
const { state, actions, query, current, canCreate } = useLibrary()
const builtIn = computed(() => current.value && roots.has(current.value.id))
const empty = computed(() => {
  if (query.value)
    return { glyph: 'search', heading: 'No matches', text: 'Try a different title or URL.' }
  if (state.value.folder === 'recent')
    return {
      glyph: 'recent',
      heading: 'Nothing recent yet',
      text: 'Bookmarks with a date added will appear here.',
    }
  if (!canCreate.value)
    return {
      glyph: 'refresh',
      heading: state.value.stale ? 'Library incomplete' : 'Waiting for Firefox',
      text: state.value.stale
        ? 'Refresh to load the latest bookmarks.'
        : 'Turn on bookmark sync in Firefox, then refresh here.',
    }
  if (current.value?.children?.length)
    return {
      glyph: 'folder',
      heading: 'No items to display',
      text: 'Check this folder in Firefox to see its contents.',
    }
  return {
    create: true,
    glyph: current.value ? 'folder' : 'all',
    heading: current.value ? 'This folder is empty' : 'Save your first bookmark',
    text: builtIn.value
      ? 'This built-in Firefox folder can be hidden while it’s empty.'
      : current.value
        ? 'Save a link here to find it on your other devices.'
        : 'Add a link now or sync your bookmarks from Firefox.',
  }
})
</script>
<template>
  <div class="empty">
    <div class="illustration"><LibraryIcon :name="empty.glyph" /></div>
    <h3>{{ empty.heading }}</h3>
    <p>{{ empty.text }}</p>
    <div v-if="query || empty.glyph === 'recent' || empty.create" class="empty-actions">
      <button v-if="query" @click="actions.clearSearch()">Clear search</button>
      <button v-else-if="empty.glyph === 'recent'" @click="actions.go()">All bookmarks</button>
      <template v-else
        ><LibraryCommand
          glyph="add"
          class="primary"
          :disabled="state.busy"
          @click="actions.editor('bookmark')"
          >Add bookmark</LibraryCommand
        ><LibraryCommand glyph="folder" :disabled="state.busy" @click="actions.editor('folder')"
          >New folder</LibraryCommand
        ></template
      >
    </div>
    <button
      v-if="empty.create && builtIn && current"
      class="hide-root"
      @click="actions.hide(current.id)"
    >
      Hide folder in this tab
    </button>
  </div>
</template>
<style scoped>
.empty {
  display: grid;
  justify-items: center;
  align-content: center;
  min-height: max(360px, calc(80svh - 140px));
  padding: 40px 18px;
  text-align: center;
}
.empty h3 {
  font-size: 1.35rem;
  letter-spacing: -0.025em;
  margin: 0;
}
.empty p {
  margin: 8px 0 0;
  max-width: 38ch;
  text-wrap: balance;
  color: var(--muted);
  line-height: 1.5;
  font-size: 15px;
}
.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 24px;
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
.illustration {
  display: grid;
  place-items: center;
  background: var(--panel);
  color: var(--accent);
  width: 74px;
  height: 88px;
  border-radius: 14px;
  box-shadow:
    -10px 3px #ff985c,
    9px -4px #8883eb;
  margin: 0 0 32px;
  transform: rotate(-8deg);
}
.illustration :deep(svg) {
  transform: scale(2);
}
</style>
