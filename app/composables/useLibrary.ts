import { computed, inject, provide, shallowRef, type InjectionKey } from 'vue'
import { visibleItems } from '../../src/client/library/navigation'
import type { LibraryView } from '../../src/client/library/controller'

const key: InjectionKey<ReturnType<typeof provideLibrary>> = Symbol('library')

// Snapshots are local to the mounted page. Preserve item identity for stale draft
// checks and keep decrypted data out of both Nuxt payloads and shared stores.
export function provideLibrary() {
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
    const active = current.value
    const text = query.value
    return all && !live.value ? visibleItems(all, active, folder.value, text) : []
  })
  const writable = computed(
    () => items.value && [...items.value.values()].some((item) => item.kind === 'folder'),
  )
  const canCreate = computed(() => !state.value?.stale && !!writable.value)
  const context = {
    state,
    actions,
    query,
    current,
    live,
    visible,
    canCreate,
    update: (next: LibraryView) => {
      view.value = next
      // Vue evaluates computed refs lazily. Release cached private rows and
      // controller closures even when the locked page no longer reads them.
      if (!next.actions) {
        void visible.value
        void actions.value
      }
    },
  }
  provide(key, context)
  return context
}
export function useLibrary() {
  // The page mounts these children only with an active session.
  const library = inject(key)!
  return {
    ...library,
    state: computed(() => library.state.value!),
    actions: computed(() => library.actions.value!),
  }
}
