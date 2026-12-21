<script setup lang="ts">
import { computed } from 'vue'
const { state, actions, query } = useLibrary()
const views = [
  { id: 'root', label: 'Folders', short: 'Folders' },
  { id: undefined, label: 'All bookmarks', short: 'All' },
  { id: 'recent', label: 'Recently added', short: 'Recent' },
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
        :key="view.label"
        type="button"
        :aria-current="!query && selected === view.id ? 'page' : undefined"
        :aria-label="view.label"
        @click="actions.go(view.id)"
      >
        <span>{{ view.label }}</span><span>{{ view.short }}</span>
      </button>
    </nav>
    <button
      type="button"
      class="browse"
      title="Jump to a folder or expand its subfolders"
      aria-haspopup="dialog"
      :aria-expanded="state.overlay?.type === 'folders'"
      @click="
        actions.show('folders', 'Folder tree', {
          trigger: $event.currentTarget as HTMLButtonElement,
        })
      "
    >
      <LibraryIcon name="tree" /><span>Folder tree</span>
    </button>
  </div>
</template>
<style scoped>
.views,
.views nav {
  display: flex;
  align-items: center;
  gap: 4px;
}
.views {
  margin: 8px var(--gutter) 0;
  flex-wrap: wrap;
}
.views nav {
  background: var(--panel);
  border-radius: 12px;
  padding: 3px;
}
#library .views button {
  background: transparent;
  border: none;
  border-radius: 9px;
  color: var(--muted);
  font-size: 14px;
  padding: 8px 12px;
}
@media (hover: hover) {
  #library .views button:enabled:hover {
    background: var(--soft);
    color: var(--ink);
  }
}
#library .views button:focus-visible {
  background: var(--soft);
  color: var(--ink);
  outline-offset: -2px;
}
#library .views nav button[aria-current] {
  color: var(--accent);
  background: var(--field);
  box-shadow: 0 1px 4px #10173320;
  font-weight: 700;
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
#library .views .browse[aria-expanded='true'] {
  background: var(--soft);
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
  .browse span {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
  }
}
</style>
