import {
  computed,
  onBeforeUnmount,
  onMounted,
  proxyRefs,
  shallowReactive,
  toRefs,
  watch,
} from 'vue'
import { createUnlock, unlockState, type UnlockOptions } from '../../src/client/library/unlock'
import { accountSources, type useBrowserTrust } from './useBrowserTrust'

export function useLibraryUnlock(
  props: UnlockOptions,
  browser: ReturnType<typeof useBrowserTrust>,
  cleanup: () => void,
) {
  const view = shallowReactive(unlockState())
  const { initialize, hide, reset, lock, canTrust, ...actions } = createUnlock(
    props,
    proxyRefs(browser),
    view,
    cleanup,
  )
  browser.onLock(lock, () => view.trustedRevision)
  watch(
    accountSources(() => props.account),
    reset,
    { flush: 'sync' },
  )
  onMounted(() => {
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', initialize)
    initialize()
  })
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', initialize)
    hide()
  })
  const { trustedRevision, ...fields } = toRefs(view)
  return {
    ...fields,
    ...actions,
    trusted: computed(() => view.ready && !!trustedRevision.value),
    canTrust: computed(canTrust),
  }
}
