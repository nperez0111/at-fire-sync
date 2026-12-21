import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
} from 'vue'
import type { AccountPageData, SyncStatus } from '../../shared/settings'
import { accountSources } from './useBrowserTrust'
import type { Summary } from '../../src/client/overview'

type Source = () => Pick<AccountPageData, 'did'> & Partial<AccountPageData>
const key: InjectionKey<ReturnType<typeof observe>> = Symbol('workspace summary')

export function useWorkspaceSummary(account: Source) {
  return inject(key, null) ?? observe(account)
}

// Keep only navigation decisions between same-document page mounts.
function destinations({ collections }: SyncStatus) {
  if (!collections) return
  return {
    bookmarks: !!collections.bookmarks,
    spaces: !!collections.spaces,
    history: !!collections.history,
    passwords: !!collections.passwords,
    clients: !!collections.clients,
  }
}
type Destinations = ReturnType<typeof destinations>
let previous: { identity: (string | undefined)[]; links: Destinations } | undefined
export function provideWorkspaceSummary(account: Source) {
  const sources = accountSources(account)
  const observer = observe(account, sources)
  provide(key, observer)
  const known = computed(() => destinations(observer.status.value))
  const inherited = shallowRef<Destinations>()
  onMounted(() => {
    const { status, binding } = account()
    const cached = previous
    if (
      (!status || status.summaryDeferred) &&
      binding &&
      cached &&
      sources.every((source, i) => source() === cached.identity[i])
    )
      inherited.value = cached.links
    watch(
      sources,
      () => {
        inherited.value = undefined
      },
      { flush: 'sync' },
    )
    watch(
      known,
      (links) => {
        previous = links && { identity: sources.map((source) => source()), links }
      },
      { immediate: true },
    )
  })
  return computed(() => (observer.loading.value ? inherited.value : known.value))
}

function observe(account: Source, sources = accountSources(account)) {
  const summary = shallowRef<Summary>()
  const status = computed<SyncStatus>(() => {
    const current: SyncStatus = { ...account().status, ...summary.value }
    if (current.spaceIssue && (current.collections !== undefined || current.bytes !== undefined))
      return { ...current, collections: undefined, bytes: undefined, spaceIssue: 'unavailable' }
    return current
  })
  function shouldLoad() {
    const { binding, status } = account()
    // Local sync timestamps can arrive before the remote collection map.
    return (
      !!binding &&
      (!status ||
        (!status.collections && (status.summaryDeferred || status.spaceIssue === 'unavailable')))
    )
  }
  const loading = ref(shouldLoad())
  let active: AbortController | undefined

  function clear() {
    active?.abort()
    active = undefined
    loading.value = false
    summary.value = undefined
  }

  async function retry() {
    const { binding } = account()
    if (active || !binding || status.value.collections !== undefined) return
    const request = new AbortController()
    active = request
    loading.value = true
    try {
      const response = await fetch('/api/workspace/summary', {
        headers: { 'x-account-binding': binding },
        cache: 'no-store',
        signal: request.signal,
      })
      if (!response.ok) throw new Error()
      const { collections, bytes, spaceIssue }: Summary = await response.json()
      if (request.signal.aborted) return
      // Only a verified collection map can establish totals, including zero.
      if (spaceIssue) summary.value = { spaceIssue, collections, bytes }
      else if (collections && typeof collections === 'object' && !Array.isArray(collections))
        summary.value = { collections, bytes, spaceIssue: undefined }
      else throw new Error()
    } catch {
      if (!request.signal.aborted) summary.value = { spaceIssue: 'unavailable' }
    } finally {
      if (active === request) {
        active = undefined
        loading.value = false
      }
    }
  }

  watch(
    [
      ...sources,
      () => account().linked,
      () => account().status?.collections,
      () => account().status?.summaryDeferred,
      () => account().status?.spaceIssue,
    ],
    clear,
    { flush: 'sync' },
  )
  onBeforeUnmount(clear)
  onMounted(() => {
    watch(
      [...sources, () => account().status],
      () => {
        if (shouldLoad()) void retry()
      },
      { immediate: true },
    )
  })
  return { status, loading, retry }
}
