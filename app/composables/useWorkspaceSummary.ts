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
type Destinations = {
  bookmarks: boolean
  spaces: boolean
  history: boolean
  passwords: boolean
  clients: boolean
}
let previous: { identity: (string | undefined)[]; links: Destinations } | undefined
export function provideWorkspaceSummary(account: Source) {
  const observer = observe(account)
  provide(key, observer)
  const sources = accountSources(account)
  const known = computed(() => {
    const { collections } = observer.status.value
    return (
      collections && {
        bookmarks: !!collections.bookmarks,
        spaces: !!collections.spaces,
        history: !!collections.history,
        passwords: !!collections.passwords,
        clients: !!collections.clients,
      }
    )
  })
  const inherited = shallowRef<Destinations>()
  onMounted(() => {
    const identity = sources.map((source) => source())
    if (
      !account().status &&
      account().binding &&
      previous?.identity.every((v, i) => v === identity[i])
    )
      inherited.value = previous.links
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

function observe(account: Source) {
  const summary = shallowRef<Summary>()
  const status = computed<SyncStatus>(() => {
    const current: SyncStatus = { ...account().status, ...summary.value }
    if (current.spaceIssue && (current.collections !== undefined || current.bytes !== undefined))
      return { ...current, collections: undefined, bytes: undefined, spaceIssue: 'unavailable' }
    return current
  })
  const loading = ref(false)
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
      ...accountSources(account),
      () => account().linked,
      () => account().status?.collections,
      () => account().status?.spaceIssue,
    ],
    clear,
    { flush: 'sync' },
  )
  onBeforeUnmount(clear)
  const shouldLoad = () =>
    !!account().binding &&
    (!account().status ||
      (account().status?.spaceIssue === 'unavailable' && !account().status?.collections))
  loading.value = shouldLoad()
  onMounted(() => {
    watch(
      [...accountSources(account), () => account().status],
      () => {
        if (shouldLoad()) void retry()
      },
      { immediate: true },
    )
  })
  return { status, loading, retry }
}
