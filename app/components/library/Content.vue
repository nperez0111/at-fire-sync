<script setup lang="ts">
import LibraryZen from './Zen.vue'
const { state, actions, live, visible, canCreate, query } = useLibrary()
</script>
<template>
  <div id="tools">
    <a v-if="state.demo" class="library-title" href="/" aria-label="AT Fire Sync home" title="Home"
      ><img width="44" height="44" alt="" src="/mark.svg" /> AT Fire Sync</a
    >
    <h1 v-if="!state.zenOnly" class="sr-only">Bookmarks</h1>
    <LibraryCommand
      v-if="state.demo && !live && state.compact"
      glyph="folder"
      aria-haspopup="dialog"
      :aria-expanded="state.overlay?.type === 'folders'"
      title="Folders"
      @click="actions.show('folders', 'Folders', { trigger: $event.currentTarget })"
      >Folders</LibraryCommand
    >
    <div v-if="!live || state.zen?.spaces.length" class="library-search" role="search">
      <LibraryIcon name="search" />
      <input
        id="find"
        type="search"
        :placeholder="
          live
            ? 'Filter tabs in this space'
            : state.demo && state.compact
              ? 'Search'
              : 'Search all bookmarks'
        "
        :aria-label="live ? 'Filter tabs in this space' : 'Search all bookmarks'"
        :aria-describedby="live && !state.zenError ? 'space-name' : undefined"
        aria-controls="rows"
        aria-keyshortcuts="/"
        enterkeyhint="search"
        :autocapitalize="live ? undefined : 'none'"
        :autocorrect="live ? undefined : 'off'"
        autocomplete="off"
        spellcheck="false"
        :value="state.query || ''"
        @input="actions.search(($event.target as HTMLInputElement).value)"
      />
      <LibraryCommand
        v-if="state.query && (live || visible.length)"
        class="clear-search"
        glyph="close"
        :label="live ? 'Clear tab filter' : 'Clear search'"
        :title="live ? 'Clear tab filter' : 'Clear search'"
        @click="actions.clearSearch()"
      />
      <kbd v-else aria-hidden="true">/</kbd>
    </div>
    <small v-if="state.demo" class="sample-note">Sample · Resets on reload</small>
    <span v-else-if="state.preview" role="status"
      >Updating…<span class="sr-only"> Read-only preview</span></span
    >
    <LibraryCommand
      v-else
      id="refresh"
      title="Refresh"
      glyph="refresh"
      :disabled="state.busy"
      @click="actions.reload()"
      >Refresh</LibraryCommand
    >
    <a
      v-if="state.demo"
      class="library-account-link"
      href="/settings"
      aria-label="Account and devices"
      title="Account and devices"
      ><svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 7 0 0 1 16 0" /></svg
    ></a>
  </div>
  <LibraryViews v-if="!state.demo && !live" />
  <p role="status" id="notice" :class="state.copied ? 'copied' : state.feedback">
    {{ state.copied || state.status
    }}<button v-if="state.draft" @click="actions.review(state.draft)">Review draft</button>
  </p>
  <div id="shelves">
    <div v-if="state.demo" class="library-rail">
      <nav aria-label="Bookmark folders" id="folders" class="folder-tree item-row-group">
        <LibraryTree rail />
      </nav>
      <LibraryOrbit />
    </div>
    <div id="contents">
      <div class="bar" :class="{ 'zen-bar': state.zenOnly }">
        <div id="trail" tabindex="-1" aria-live="polite" aria-atomic="true">
          <h1 v-if="state.zenOnly">Zen Spaces</h1>
          <LibraryTrail v-else />
        </div>
        <LibraryCommand
          v-if="!live && visible.length"
          glyph="add"
          id="new"
          class="primary"
          :disabled="state.busy || !canCreate"
          :aria-describedby="
            state.folder === 'root' && !query && canCreate ? 'new-destination' : undefined
          "
          :aria-haspopup="state.compact ? 'dialog' : undefined"
          :aria-expanded="state.overlay?.trigger?.id === 'new'"
          @click="actions.popup($event.currentTarget, 'New', { create: true })"
          >New</LibraryCommand
        >
      </div>
      <div id="rows"><LibraryZen v-if="live" /><LibraryRows v-else /></div>
    </div>
    <nav v-if="state.demo" id="library-tabs" aria-label="Bookmark views"><LibraryTabs /></nav>
  </div>
  <LibraryOverlay v-if="state.overlay" :key="state.overlay.key" :overlay="state.overlay" />
</template>
