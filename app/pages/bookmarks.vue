<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { provideLibrary } from '../composables/useLibrary'
import { createSession } from '../../src/client/library/session.js'
import { post } from '../../src/client/form.js'
import { supported } from '../../src/client/passkey.js'
import KeyEntry from '../components/KeyEntry.vue'
import LibraryZen from '../components/library/Zen.vue'
import SiteTheme from '../components/SiteTheme.vue'

type Account = { did: string; binding: string; keyId?: string }
const demo = Object.hasOwn(useRoute().query, 'demo')
const account = demo ? null : await usePageData<Account>('/api/bookmarks')
const { state, actions, live, visible, canCreate, update } = provideLibrary()
const backup = ref<InstanceType<typeof KeyEntry>>()
const passkeyButton = ref<HTMLButtonElement>()
const passkey = shallowRef<Awaited<ReturnType<typeof post>>>()
const session = createSession(
  { did: account?.did, accountBinding: account?.binding, keyId: account?.keyId },
  update,
)
function open(withPasskey = false) {
  if (!account || state.value?.opening || state.value?.busy || state.value?.ready) return
  if (withPasskey) backup.value?.clear()
  void session.open(
    withPasskey ? '' : backup.value?.take(),
    withPasskey ? passkey.value : undefined,
  )
}
function hide() {
  backup.value?.clear()
  session.lock()
}
function lock() {
  backup.value?.clear()
  session.lock('Bookmarks locked. You’re still signed in.')
  void nextTick(() => {
    if (passkey.value) passkeyButton.value?.focus()
    else backup.value?.focus()
  })
}
onMounted(() => {
  if (demo) {
    void session.demo()
    return
  }
  if (!account) return
  window.addEventListener('pagehide', hide)
  Promise.all([supported(), post('/passkey/load', {})])
    .then(([available, result]) => {
      if (available && result.did === account.did && result.entries.length) passkey.value = result
    })
    .catch(() => {})
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', hide)
  session.dispose()
})
</script>
<template>
  <div class="library-page">
    <main id="library" :data-account-binding="account?.binding">
      <a v-if="account && !state?.ready" href="/" class="entry-brand"
        ><img width="42" height="42" src="/mark.svg" alt="" /> AT Fire Sync</a
      >
      <div
        v-if="account"
        id="entry"
        :hidden="state?.busy || state?.ready"
        :inert="state?.opening || state?.busy || state?.ready"
      >
        <LibraryTitle />
        <p>Unlock your Firefox bookmarks for 15 minutes in this tab.</p>
        <p class="library-account"><strong>Account</strong><bdi>{{ account.did }}</bdi></p>
        <button ref="passkeyButton" id="passkey" :hidden="!passkey" @click="open(true)">
          Unlock with passkey
        </button>
        <div>
          <KeyEntry
            ref="backup"
            label="Recovery key"
            placeholder="Paste your recovery key"
            :disabled="state?.opening || state?.busy || state?.ready"
            @submit="open()"
          />
        </div>
        <button id="unlock" @click="open()">Unlock bookmarks</button>
      </div>
      <div id="tools" :hidden="!state?.ready">
        <a class="library-title" href="/" aria-label="AT Fire Sync home" title="Home"
          ><img width="44" height="44" alt="" src="/mark.svg" /> AT Fire Sync</a
        >
        <h1 class="sr-only">Bookmarks</h1>
        <div class="library-search" role="search">
          <LibraryIcon name="search" />
          <input
            id="find"
            type="search"
            :placeholder="
              live ? 'Filter tabs' : state?.compact ? 'Search' : 'Search titles and URLs'
            "
            :aria-label="live ? 'Filter tabs in this space' : 'Search all bookmarks'"
            aria-controls="rows"
            aria-keyshortcuts="/"
            enterkeyhint="search"
            autocomplete="off"
            spellcheck="false"
            :value="state?.query || ''"
            @input="actions?.search(($event.target as HTMLInputElement).value)"
          /><kbd aria-hidden="true">/</kbd>
        </div>
        <small v-if="demo" class="sample-note">Sample · Resets on reload</small>
        <template v-else
          ><LibraryCommand
            id="refresh"
            title="Refresh"
            glyph="refresh"
            :disabled="state?.busy"
            @click="actions?.reload()"
            >Refresh</LibraryCommand
          ><LibraryCommand id="lock" title="Lock" glyph="lock" @click="lock"
            >Lock</LibraryCommand
          ></template
        >
        <a
          class="library-account-link"
          href="/settings"
          aria-label="Account and devices"
          title="Account and devices"
          ><svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 7 0 0 1 16 0" /></svg
        ></a>
      </div>
      <p role="status" id="notice" :class="state?.copied ? 'copied' : state?.feedback">
        {{ state?.copied || state?.status
        }}<button v-if="state?.draft" @click="actions?.review(state.draft)">Review draft</button>
      </p>
      <button
        v-if="account && !state?.ready && (state?.opening || state?.busy)"
        class="load-more"
        @click="lock"
      >
        Cancel
      </button>
      <div id="shelves" :hidden="!state?.ready">
        <div class="library-rail">
          <nav aria-label="Bookmark folders" id="folders" class="folder-tree">
            <LibraryTree v-if="state?.ready" rail />
          </nav>
          <LibraryOrbit />
        </div>
        <div id="contents">
          <div class="bar">
            <div id="trail" tabindex="-1" aria-live="polite" aria-atomic="true">
              <LibraryTrail v-if="state?.ready" />
            </div>
            <LibraryCommand
              v-if="state?.ready && visible.length"
              glyph="add"
              id="new"
              class="primary"
              :disabled="state.busy || !canCreate"
              :aria-expanded="state.overlay?.trigger?.id === 'new'"
              @click="actions?.popup($event.currentTarget, 'New', { create: true })"
              >New</LibraryCommand
            >
          </div>
          <div id="rows">
            <template v-if="state?.ready"
              ><LibraryZen v-if="live" /><LibraryRows v-else
            /></template>
          </div>
        </div>
        <nav id="library-tabs" aria-label="Bookmark views"><LibraryTabs v-if="state?.ready" /></nav>
      </div>
      <LibraryOverlay v-if="state?.overlay" :key="state.overlay.key" :overlay="state.overlay" />
    </main>
    <footer class="wrap">
      <nav aria-label="Library links">
        <a href="/">Home</a>
        <a href="/setup">Setup</a>
        <a href="/settings">Account &amp; devices</a>
        <a href="/privacy">Privacy</a>
        <a href="/#faq">FAQ</a>
      </nav>
      <SiteTheme />
    </footer>
  </div>
</template>
<style scoped src="../components/library/library.css"></style>
<style scoped src="../components/library/navigation.css"></style>
<style scoped src="../components/library/rows.css"></style>
<style scoped src="../components/library/overlay.css"></style>
<style scoped src="../components/library/responsive.css"></style>
<style scoped src="../components/library/zen.css"></style>
<style scoped src="../components/library/editor.css"></style>
<style scoped>
footer,
footer nav {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: 0 20px;
}
footer {
  border-top: 1px solid var(--line);
  padding-block: 14px;
  font-size: 13px;
}
footer a {
  color: var(--ink);
  text-decoration: none;
  line-height: 44px;
}
footer a:hover {
  color: var(--accent);
  text-decoration: underline;
}
@media (max-width: 780px) {
  .library-page:has(#tools:not([hidden])) {
    padding-bottom: calc(66px + env(safe-area-inset-bottom));
  }
}
</style>
