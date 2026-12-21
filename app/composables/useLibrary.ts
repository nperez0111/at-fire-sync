import { computed, inject, provide, shallowRef, type ComputedRef, type InjectionKey } from 'vue'
import { visibleItems } from '../../src/client/library/navigation'
import type { Item, LibraryView } from '../../src/client/library/controller'

type MountedLibrary = ReturnType<typeof provideLibrary> & {
  state: ComputedRef<LibraryView['state']>
  actions: ComputedRef<LibraryView['actions']>
}
const key: InjectionKey<ReturnType<typeof provideLibrary>> = Symbol('library')

// Snapshots are local to the mounted page. Preserve item identity for stale draft
// checks and keep decrypted data out of both Nuxt payloads and shared stores.
export function provideLibrary(openBookmarks: () => void) {
  const view = shallowRef<LibraryView>()
  const state = computed(() => view.value?.state)
  const actions = computed(() => view.value?.actions)
  const query = computed(() => state.value?.query?.trim().toLowerCase() || '')
  const items = computed(() => state.value?.items)
  const folder = computed(() => state.value?.folder)
  const current = computed(() => (folder.value ? items.value?.get(folder.value) : undefined))
  const live = computed(() => folder.value === 'live')
  const visible = computed(() => {
    const all = items.value
    if (!all || live.value) return []
    const hidden = folder.value === 'root' && !query.value ? state.value?.hiddenRoots : undefined
    return visibleItems(all, current.value, folder.value, query.value, hidden)
  })
  const writable = computed(() => {
    if (!items.value) return false
    for (const item of items.value.values()) {
      if (item.kind === 'folder') return true
    }
    return false
  })
  const canCreate = computed(() => !state.value?.preview && !state.value?.stale && writable.value)
  const canSaveTab = computed(() => !state.value?.busy && (state.value?.zenOnly || canCreate.value))
  const context = {
    openBookmarks,
    state,
    actions,
    query,
    current,
    live,
    visible,
    canCreate,
    canSaveTab,
    saveTab(item: Item, canEdit?: boolean) {
      if (!canSaveTab.value) return
      void actions.value?.loadDestinations()
      actions.value?.show('saveTab', 'Save to Firefox bookmarks', { item, canEdit })
    },
    update: (next?: LibraryView) => {
      view.value = next
      // Vue evaluates computed refs lazily. Release cached private rows and
      // controller closures even when the locked page no longer reads them.
      if (!next) {
        void visible.value
        void actions.value
        void current.value
        void query.value
        void canCreate.value
      }
    },
  }
  provide(key, context)
  return context
}
export function useLibrary() {
  // The page mounts these children only with an active session.
  return inject(key) as MountedLibrary
}
