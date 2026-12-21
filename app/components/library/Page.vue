<script setup lang="ts">
import type { WorkspaceData } from '../../../shared/settings'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { provideLibrary } from '../../composables/useLibrary'
import type { PreparedUnlock } from '../../../src/client/library-unlock'
import { createSession } from '../../../src/client/library/session.js'
import WorkspaceShell from '../workspace/Shell.vue'
import UnlockPanel from '../unlock/Panel.vue'
import LibraryContent from './Content.vue'
import SiteTheme from '../SiteTheme.vue'

const props = defineProps<{
  account?: WorkspaceData
  zenOnly?: boolean
}>()
const emit = defineEmits<{ libraryView: [view: 'bookmarks' | 'zen'] }>()
const { state, actions, update } = provideLibrary(() => emit('libraryView', 'bookmarks'))
const panel = ref<InstanceType<typeof UnlockPanel>>()
const panelKey = ref(0)
// The panel may still be verifying trusted access after the data arrives.
const unlockMode = ref<'temporary' | 'trusted'>()
watch(
  unlockMode,
  (mode) => {
    if (mode) actions.value?.restoreScroll()
  },
  { flush: 'post' },
)
// Keep history across views, but take cache access only from the current
// unlock. Neither the cache nor the prepared key belongs in reactive state.
const options = {
  get zenOnly() {
    return props.zenOnly
  },
}
const session = createSession(options, update, (message) => panel.value?.invalidate(message))
function open(prepared: PreparedUnlock, signal: AbortSignal) {
  return session.open(prepared, signal)
}
function mountedView(mounted: boolean, trusted: boolean, previewing: boolean) {
  unlockMode.value = mounted ? (trusted || previewing ? 'trusted' : 'temporary') : undefined
  // Only a rendered, verified slot can release a staged snapshot. A failed
  // attempt also clears previewing, but unmounts the slot instead.
  if (!mounted || previewing) return
  const focused = state.value?.preview ? document.activeElement : null
  session.confirm()
  if (focused?.closest('#library'))
    void nextTick(() => {
      if (!focused.isConnected && document.activeElement === document.body)
        document.querySelector<HTMLElement>('#trail')?.focus({ preventScroll: true })
    })
}
let switching: { pending: boolean } | undefined
function lock() {
  switching = undefined
  session.lock()
}
async function switchView() {
  const gate = panel.value
  if (!props.account || !gate) return
  // The panel serializes live checks. Back/Forward can change the destination
  // during either check or the read. Cancel the read and follow the last URL.
  if (!switching && (!unlockMode.value || gate.previewing || state.value?.preview)) {
    // Drop the entry form, passkey lookup and any unfinished unlock even
    // when the attempt hasn't opened a controller yet.
    lock()
    panelKey.value++
    return
  }
  if (switching) {
    session.dispose()
    switching.pending = true
    return
  }
  // Start the authenticated local read in parallel with the panel's gate.
  // Never wait on it: the foreground opens even if IndexedDB is stalled.
  void session.switchView()
  const turn = { pending: false }
  switching = turn
  try {
    do {
      turn.pending = false
      const visibility = new AbortController()
      let expiry: ReturnType<typeof setTimeout> | undefined
      const hide = () => {
        visibility.abort()
        clearTimeout(expiry)
        if (switching === turn) gate.previewing = false
      }
      const verified = await gate
        .switchView(async (prepared, signal) => {
          if (turn.pending || switching !== turn) return
          // The panel has just verified the session and saved revision. Its
          // existing preview slot keeps the same controller through promotion.
          if (session.adopt(prepared, signal)) {
            gate.previewing = true
            expiry = setTimeout(hide, 12_000)
            signal.addEventListener('abort', hide, { once: true, signal: visibility.signal })
            document.addEventListener('visibilitychange', hide, { signal: visibility.signal })
          }
          try {
            await open(prepared, signal)
          } catch (error) {
            // A superseded controller was locally disposed; its owner is still live.
            if (
              !turn.pending ||
              signal.aborted ||
              !(error instanceof DOMException && error.name === 'AbortError')
            )
              throw error
          }
        })
        .finally(hide)
      if (switching !== turn) return
      // Verification failures already emitted lock and preserved their reason.
      // A declined switch must never leave a ready panel without a controller.
      if (!verified) return gate.invalidate()
    } while (turn.pending)
  } finally {
    if (switching === turn) switching = undefined
  }
}
watch(() => props.zenOnly, switchView, { flush: 'sync' })
function resetLockedEntry() {
  if (!props.account || switching || unlockMode.value) return
  // Folder and search entries keep the same route. Compare before the router
  // updates the props; the view watcher handles cross-route traversal once.
  const destination = location.pathname.toLowerCase().replace(/\/+$/, '')
  if (destination === (props.zenOnly ? '/zen' : '/bookmarks')) panelKey.value++
}
onMounted(() => {
  if (!props.account) void session.demo()
  else window.addEventListener('popstate', resetLockedEntry, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('popstate', resetLockedEntry, true)
  lock()
})
function isolateDialogKeys(event: KeyboardEvent) {
  // Keep the workspace drawer's keystrokes out of document-level library shortcuts.
  if (event.target instanceof Element && event.target.closest('dialog[open]'))
    event.stopPropagation()
}
</script>
<template>
  <WorkspaceShell
    v-if="account"
    v-bind="account"
    :unlock-mode="unlockMode"
    @keydown="isolateDialogKeys"
    @bookmark-root="actions?.go('root')"
    @library-view="emit('libraryView', $event)"
  >
    <UnlockPanel
      v-slot="{ trusted, previewing }"
      :key="panelKey"
      ref="panel"
      :account="account"
      :title="zenOnly ? 'Zen Spaces' : 'Bookmarks'"
      :open="open"
      :preview="session.preview"
      @lock="lock"
    >
      <div
        v-if="state?.ready && state.zenOnly === !!zenOnly"
        :ref="(element) => mountedView(!!element, trusted, previewing)"
        id="library"
        class="workspace-library"
        @drop.capture="state.preview && $event.preventDefault()"
      >
        <LibraryContent />
      </div>
    </UnlockPanel>
  </WorkspaceShell>
  <div v-else class="library-page">
    <main id="library"><LibraryContent v-if="state?.ready" /></main>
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
<style scoped src="./library.css"></style>
<style scoped src="./navigation.css"></style>
<style scoped src="./rows.css"></style>
<style scoped src="./overlay.css"></style>
<style scoped src="./responsive.css"></style>
<style scoped src="./zen.css"></style>
<style scoped src="./editor.css"></style>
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
    --demo-footer: calc(66px + env(safe-area-inset-bottom, 0px));
    padding-bottom: var(--demo-footer);
  }
}
</style>
