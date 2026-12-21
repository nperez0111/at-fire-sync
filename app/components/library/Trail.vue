<script setup lang="ts">
import { computed } from 'vue'
import { roots, path } from '../../../src/client/library/navigation'
const { state, actions, query, current, visible, live, canCreate } = useLibrary()
const atRoot = computed(() => state.value.folder === 'root' && !query.value)
const heading = computed(() =>
  live.value
    ? 'Zen Spaces'
    : query.value
      ? 'Search results'
      : atRoot.value
        ? 'Firefox bookmarks'
        : (current.value?.title ??
          (state.value.folder === 'recent' ? 'Recently added' : 'All bookmarks')),
)
const ancestors = computed(() => {
  if (live.value || atRoot.value) return []
  const folders = query.value ? [] : path(state.value.items, state.value.folder).slice(0, -1)
  return state.value.demo ? folders : [{ id: 'root', title: 'Bookmarks' }, ...folders]
})
</script>
<template>
  <nav v-if="ancestors.length" class="crumbs" aria-label="Bookmark path">
    <template v-for="(f, index) in ancestors" :key="f.id">
      <LibraryIcon v-if="index" name="next" />
      <button
        :title="index === ancestors.length - 1 ? `Up to ${f.title}` : f.title"
        @click="actions.go(f.id)"
      >
        <LibraryIcon v-if="index === ancestors.length - 1" name="up" />
        <span>{{ f.title }}</span>
      </button>
    </template>
    <span class="sr-only" aria-current="page">{{ heading }}</span>
  </nav>
  <h2 :title="heading" :class="{ 'sr-only': atRoot && state.compact && !state.stale }">
    {{ heading }}
  </h2>
  <div v-if="atRoot && !state.stale" class="root-summary">
    <span>{{ `${visible.length} ${visible.length === 1 ? 'folder' : 'folders'}` }}</span>
    <LibraryDestinationHint
      v-if="canCreate && visible.length"
      id="new-destination"
      :hidden="visible.some((item) => item.id === 'unfiled')"
    />
  </div>
  <small v-else-if="visible.length" :class="{ 'result-count': query }">{{ visible.length }}</small>
  <LibraryItemActions
    v-if="!query && current && !roots.has(current.id) && !state.busy && !state.stale"
    folder
    :item="current"
    :title="current.title"
  />
</template>
<style scoped>
#library #trail h2 {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
#library #trail:has(.root-summary) h2 {
  max-width: 100%;
  white-space: normal;
  line-height: 1.25;
  min-height: 0;
}
#library .root-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
  flex-basis: 100%;
  margin-top: 3px;
  color: var(--muted);
  font-size: 14px;
}
#library #trail:has(.icon-button) h2 {
  max-width: calc(100% - 110px);
}
#library #trail small {
  background: var(--panel);
  color: var(--muted);
  font-weight: 550;
  padding: 2px 9px;
  border-radius: 12px;
  font-variant-numeric: tabular-nums;
}
#library #trail .crumbs {
  flex: 0 0 100%;
  font-size: 14px;
  flex-wrap: wrap;
  margin-bottom: 2px;
}
#library #trail .crumbs button {
  border: none;
  background: transparent;
  color: var(--accent);
  padding-inline: 3px;
  gap: 5px;
  max-width: calc(100% - 20px);
}
#library #trail .crumbs button:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
#library #trail .crumbs button svg {
  width: 16px;
  height: 16px;
  opacity: 1;
}
@media (max-width: 780px) {
  #library #trail small:not(.result-count) {
    display: none;
  }
  #library .root-summary {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--ink);
  }
  #library .root-summary #new-destination {
    color: var(--muted);
    font-size: 13px;
    font-weight: 450;
    line-height: 1.3;
  }
  #library #trail .crumbs button {
    min-height: 40px;
  }
  #library #trail h2 {
    font-size: 19px;
    min-height: 44px;
    line-height: 38px;
    max-width: 100%;
  }
  #library #trail:has(.icon-button) h2 {
    max-width: calc(100% - 54px);
  }
}
</style>
