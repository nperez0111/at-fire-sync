<script setup lang="ts">
import LibraryZen from './Zen.vue'
import { computed } from 'vue'
const { state, actions, live, visible, canCreate, query } = useLibrary()
const searchLabel = computed(() =>
  live.value ? 'Filter tabs in this space' : 'Search all bookmarks',
)
const clearLabel = computed(() => (live.value ? 'Clear tab filter' : 'Clear search'))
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
      aria-label="Folders"
      @click="actions.show('folders', 'Folders', { trigger: $event.currentTarget })"
      >Folders</LibraryCommand
    >
    <div v-if="!live || state.zen?.spaces.length" class="library-search" role="search">
      <LibraryIcon name="search" />
      <input
        id="find"
        type="search"
        :placeholder="!live && state.demo && state.compact ? 'Search' : searchLabel"
        :aria-label="searchLabel"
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
        :label="clearLabel"
        :title="clearLabel"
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
      aria-label="Refresh"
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
      <div
        class="bar"
        :class="{ 'zen-bar': state.zenOnly, 'sr-only': state.zenOnly && state.compact }"
      >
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
<style scoped>
#library h1 {
  display: flex;
  align-items: center;
  gap: 0.3em;
  font-size: clamp(30px, 3.6vw, 40px);
  font-weight: 750;
}
#library #tools,
#library .bar,
#library #trail {
  display: flex;
  align-items: center;
  gap: 12px;
}
#library #notice {
  font-size: 14px;
  color: var(--muted);
}
#library #tools {
  position: sticky;
  z-index: 3;
  top: 0;
  gap: 8px;
  background: var(--paper);
  border-bottom: 1px solid var(--line);
  padding-right: var(--gutter);
}
#library #contents :deep(:is(.bookmark-row, #trail, .zen-row, #zen summary, .zen-rail button)) {
  scroll-margin-top: 82px;
}
#library .library-title {
  text-decoration: none;
  flex: none;
  display: flex;
  align-items: center;
}
@media (width > 780px) {
  #library .library-title {
    gap: 10px;
    font-size: 21px;
    font-weight: 720;
    letter-spacing: -0.03em;
    color: white;
    width: var(--rail);
    padding-left: 24px;
    height: 72px;
    background: #101733;
    border-right: 1px solid #323e64;
  }
}
#library #tools button,
#library .library-account-link {
  color: var(--ink);
  background: var(--field);
  padding: 8px 10px;
  min-height: 44px;
  border: 1px solid var(--line);
  border-radius: 8px;
  font: 540 14px/1.4 var(--sans);
}
#library .library-account-link {
  display: grid;
  place-items: center;
  border-radius: 50%;
  margin-left: 6px;
  padding: 0;
  width: 38px;
  flex: none;
}
@media (hover: hover) {
  #library #tools button:enabled:hover,
  #library .library-account-link:hover {
    background: var(--soft);
  }
}
#library .library-search {
  position: relative;
  flex: 1;
  min-width: 0;
  margin: 0 auto 0 calc(var(--gutter) - 8px);
}
#library .library-search kbd,
#library .library-search > svg {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  color: var(--muted);
  pointer-events: none;
}
#library .library-search kbd {
  right: 12px;
  font: 13px/20px var(--sans);
  border: 1px solid var(--line);
  border-radius: 5px;
  width: 20px;
  text-align: center;
}
#library .library-search:focus-within kbd,
#library #find:not(:placeholder-shown) + kbd {
  display: none;
}
#library .library-search > svg {
  left: 14px;
}
#library .library-search:has(.clear-search) #find {
  padding-right: 44px;
}
#library .library-search:has(.clear-search) #find::-webkit-search-cancel-button {
  display: none;
}
#library #tools .library-search .clear-search {
  position: absolute;
  inset: 0 0 0 auto;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--muted);
}
#library #tools .library-search .clear-search:hover {
  background: var(--soft);
  color: var(--ink);
}
#library #find {
  background: var(--panel);
  padding-left: 44px;
  border-color: var(--border);
  margin: 0;
  border-radius: 9px;
  min-height: 44px;
  font-size: 16px;
}
#library #find:focus {
  background: var(--field);
  border-color: var(--accent);
}
#library #notice:not(:empty) {
  margin: 16px auto;
  padding: 12px 16px;
  color: var(--ink);
  background: var(--soft);
  border-radius: 12px;
}
#library #notice:is(.saved, .saving, .copied):not(:empty) {
  position: fixed;
  inset: auto 0 max(24px, env(safe-area-inset-bottom));
  width: fit-content;
  margin: auto;
  z-index: 4;
  display: flex;
  align-items: center;
  pointer-events: none;
  background: var(--ink);
  color: var(--paper);
  box-shadow: var(--lift);
  border-radius: 32px;
  padding: 11px 20px;
}
#library #notice:is(.saved, .copied)::before {
  content: '✓';
  margin-right: 8px;
}
#library #notice.saving::before {
  content: '';
  width: 12px;
  height: 12px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  margin-right: 9px;
}
@media (prefers-reduced-motion: no-preference) {
  #library.workspace-library #tools {
    animation: toolbar-arrival 160ms var(--motion-ease);
  }
  #library #notice:is(.saved, .copied)::before {
    animation: af-confirm 240ms var(--motion-ease);
  }
  #library #notice.saving::before {
    animation: library-spin 800ms linear infinite;
  }
}
@keyframes toolbar-arrival {
  from {
    transform: translateY(4px);
  }
}
@keyframes library-spin {
  to {
    transform: rotate(1turn);
  }
}
#library #shelves:not([hidden]) {
  display: grid;
  grid-template-columns: var(--rail) minmax(0, 1fr);
  min-height: calc(100dvh - 73px);
}
#library .library-rail {
  color-scheme: dark;
  --paper: #101733;
  --ink: #f6f7ff;
  --muted: #c1c6d9;
  --line: #323e64;
  --panel: #182345;
  --selection: #26365f;
  --soft: var(--selection);
  --accent: #adbfff;
  --focus: #ff985c;
  color: var(--ink);
  background: var(--paper);
  border-right: 1px solid var(--line);
  position: sticky;
  top: 73px;
  height: calc(100dvh - 73px);
  display: flex;
  flex-direction: column;
}
#library #folders {
  overflow: auto;
  scrollbar-width: thin;
  padding: 24px 12px;
}
#library.workspace-library #shelves {
  display: block;
  min-height: 0;
}
#library.workspace-library #tools,
#library.workspace-library #shelves {
  --library-toolbar-inset: 14px;
  /* Keep the sticky Zen heading below the controls and bottom divider. */
  --library-toolbar-height: calc(44px + 2 * var(--library-toolbar-inset) + 1px);
}
#library.workspace-library #tools {
  min-height: var(--library-toolbar-height);
  padding-block: var(--library-toolbar-inset);
  padding-left: 8px;
}
#library.workspace-library #tools #refresh {
  gap: 6px;
  border-color: var(--border);
  border-radius: 9px;
  margin-inline-start: auto;
}
#library.workspace-library #notice:not(.saved, .saving, .copied) {
  margin-inline: var(--gutter);
}
#library .bar {
  padding: 10px 0;
  justify-content: space-between;
  border-bottom: 1px solid var(--line);
}
#library #new {
  flex: none;
  padding-inline: 16px;
  gap: 6px;
  justify-content: center;
  font-size: 14px;
  min-height: 44px;
  padding-block: 7px;
  border-radius: 100px;
}
#library #new::after {
  content: '';
  width: 7px;
  height: 7px;
  margin: 0 3px 4px;
  border: solid currentColor;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}
#library #new[aria-expanded='true']::after {
  transform: translateY(3px) rotate(225deg);
}
#library #new:enabled:active {
  box-shadow: inset 0 0 0 2px var(--action-primary-text);
}
@media (prefers-reduced-motion: no-preference) {
  #library #new,
  #library #new::after {
    transition:
      background-color 140ms var(--motion-ease),
      transform 160ms var(--motion-ease);
  }
  #library #new:enabled:active {
    transform: scale(0.97);
  }
}
#library #trail {
  flex: 1;
  min-width: 0;
  flex-wrap: wrap;
  gap: 0 10px;
  border-radius: 6px;
}
#library #trail :deep(:is(h1, h2)) {
  font: 680 clamp(22px, 2vw, 28px)/1.2 var(--sans);
  letter-spacing: -0.04em;
  max-width: calc(100% - 56px);
  padding-block: 3px;
}
#library #rows:has(.bookmark-row) {
  padding-top: 4px;
}
#library .bar:has(.root-summary) {
  border-color: var(--hairline);
}
#library #contents {
  container-type: inline-size;
  margin-inline: var(--gutter);
}
#library #library-tabs {
  display: none;
}
@media (max-width: 780px) {
  #library #library-tabs {
    display: flex;
    position: fixed;
    inset: auto 0 0;
    z-index: 3;
    padding: 5px 10px calc(5px + env(safe-area-inset-bottom));
    background: #101733;
    border-top: 1px solid #323e64;
  }
  #library #contents :deep(:is(.bookmark-row, a[href], button, summary, #trail)) {
    scroll-margin-bottom: calc(14px + var(--library-footer));
  }
  #library #notice:is(.saved, .saving, .copied):not(:empty) {
    bottom: calc(12px + var(--library-footer));
  }
  #library #shelves:not([hidden]) {
    display: block;
  }
  #library .library-rail,
  #library .library-search kbd {
    display: none;
  }
  #library #tools {
    gap: 2px;
    padding: 10px 12px;
  }
  #library .library-title {
    font-size: 0;
    padding-right: 8px;
    gap: 0;
  }
  #library .library-title img {
    width: 32px;
    height: 32px;
  }
  #library:not(.workspace-library) #tools {
    flex-wrap: wrap;
  }
  #library #tools .sample-note {
    order: 1;
    width: 100%;
    font-size: 12px;
    padding: 3px 4px 0;
  }
  #library .library-search {
    margin: 0 6px 0 0;
  }
  #library #find {
    font-size: 16px;
    padding-left: 35px;
  }
  #library .library-search svg {
    left: 10px;
  }
  #library #tools button {
    padding: 8px;
    gap: 6px;
    min-height: 44px;
    min-width: 44px;
  }
  #library #tools .library-search .clear-search {
    inset-block: 0;
    justify-content: center;
  }
  #library.workspace-library #tools,
  #library.workspace-library #shelves {
    --library-toolbar-inset: 6px;
  }
  #library.workspace-library #tools {
    padding: var(--library-toolbar-inset) 12px;
    justify-content: flex-end;
  }
  #library.workspace-library #find,
  #library #new {
    min-height: 44px;
  }
  #library .bar {
    padding: 6px 0;
    gap: 8px;
  }
  #library #contents {
    margin-inline: 12px;
  }
  /* The workspace header already names Zen. Keep the keyboard landing point. */
  #library .zen-bar:has(#trail:focus-visible) + #rows {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
    border-radius: 22px;
  }
  #library #new {
    padding-inline: 10px;
  }
}
@media (max-width: 480px) {
  #library #tools button {
    width: 44px;
    justify-content: center;
  }
  #library #tools button :deep(span) {
    display: none;
  }
}
@media (max-width: 360px) {
  #library:not(.workspace-library) #tools {
    row-gap: 6px;
  }
  /* The search moves to its own line, leaving space for the Folders label. */
  #library:not(.workspace-library) #tools button[aria-haspopup] {
    width: auto;
  }
  #library:not(.workspace-library) #tools button :deep(span) {
    display: inline;
  }
  #library #tools .library-title {
    margin-right: auto;
  }
  #library:not(.workspace-library) .library-search {
    order: 1;
    flex-basis: 100%;
    margin: 0;
  }
}
#library .bar.zen-bar {
  padding: 14px 0 0;
  border: none;
}
</style>
