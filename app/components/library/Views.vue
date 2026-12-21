<script setup lang="ts">
import { computed } from 'vue'
import { shortcuts } from '../../../src/client/library/navigation'
const { state, actions, query } = useLibrary()
const views = [
  { id: 'root', text: 'Folders', short: 'Folders' },
  ...shortcuts.map((view) => ({ ...view, short: view.id === 'recent' ? 'Recent' : 'All' })),
]
const selected = computed(() => {
  const { folder } = state.value
  return folder === undefined || folder === 'recent' ? folder : 'root'
})
</script>
<template>
  <div class="views">
    <nav aria-label="Bookmark views">
      <button
        v-for="view in views"
        :key="view.text"
        type="button"
        :aria-current="!query && selected === view.id ? 'page' : undefined"
        :aria-label="view.text"
        @click="actions.go(view.id)"
      >
        <span>{{ view.text }}</span><span>{{ view.short }}</span>
      </button>
    </nav>
    <LibraryCommand
      glyph="tree"
      class="browse"
      aria-label="Folder tree"
      title="Jump to a folder or expand its subfolders"
      aria-haspopup="dialog"
      :aria-expanded="state.overlay?.type === 'folders'"
      @click="actions.show('folders', 'Folder tree', { trigger: $event.currentTarget })"
      >Folder tree</LibraryCommand
    >
  </div>
</template>
<style scoped>
.views {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 12px var(--gutter) 0;
  flex-wrap: wrap;
}
.views nav {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  background: var(--panel);
  border-radius: 12px;
  padding: 2px;
}
#library .views button {
  background: transparent;
  border: none;
  border-radius: 9px;
  color: var(--muted);
  font-size: 14px;
  font-weight: 600;
  padding: 8px 12px;
}
@media (hover: hover) {
  #library .views button:enabled:where(:not([aria-current])):hover {
    background: color-mix(in srgb, var(--accent) 12%, var(--panel));
    color: var(--ink);
  }
  #library .views .browse:enabled:hover {
    border-color: var(--accent);
  }
}
#library .views button:focus-visible {
  background: var(--soft);
  color: var(--ink);
  outline: 3px solid var(--focus);
  outline-offset: 1px;
}
#library .views nav button[aria-current] {
  color: var(--paper);
  background: var(--accent);
  box-shadow: 0 2px 4px color-mix(in srgb, var(--accent) 20%, transparent);
}
#library .views .browse {
  margin-left: auto;
  color: var(--accent);
  gap: 6px;
  padding: 6px 10px;
  min-height: 44px;
  border: 1px solid var(--line);
  background: var(--field);
  border-radius: 8px;
}
#library .views .browse:is(:focus-visible, [aria-expanded='true']) {
  background: var(--soft);
  border-color: var(--accent);
  color: var(--accent);
}
#library .views button:active {
  box-shadow: inset 0 0 0 2px currentColor;
}
@media (prefers-reduced-motion: no-preference) {
  #library .views button {
    transition:
      background-color 160ms var(--motion-ease),
      border-color 160ms var(--motion-ease),
      color 160ms var(--motion-ease),
      transform 140ms var(--motion-ease);
  }
  #library .views button:active {
    transform: scale(0.96);
  }
}
.views nav button span + span {
  display: none;
}
@media (max-width: 930px) {
  .views nav {
    gap: 0;
  }
  #library .views button {
    padding-inline: 9px;
  }
  .views nav button span:first-of-type {
    display: none;
  }
  .views nav button span + span {
    display: inline;
  }
}
@media (max-width: 780px) {
  .views {
    flex-wrap: nowrap;
    gap: 8px;
    margin-top: 4px;
    margin-inline: 12px;
  }
  .views nav {
    display: flex;
    flex: 1;
  }
  #library .views nav button {
    flex: 1 0 auto;
    padding-inline: 5px;
    min-width: 44px;
  }
  #library .views .browse {
    flex: none;
    padding-inline: 8px;
  }
}
@media (max-width: 360px) {
  #library .views .browse {
    width: 44px;
    justify-content: center;
  }
  .browse :deep(span) {
    display: none;
  }
}
</style>
