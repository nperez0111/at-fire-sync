import { computed, inject, provide, type InjectionKey } from 'vue'
import type { SettingsData } from '../../../shared/settings'
import { overview } from '../../../src/client/overview'
import { useBrowserTrust } from '../../composables/useBrowserTrust'
import { useWorkspaceSummary } from '../../composables/useWorkspaceSummary'
import { useClock } from './useClock'

const key: InjectionKey<ReturnType<typeof provideOverview>> = Symbol('overview')

export function provideOverview(source: () => SettingsData) {
  const account = computed(source)
  const browser = useBrowserTrust(source)
  const summary = useWorkspaceSummary(source)
  const info = computed(() => overview(account.value, summary.status.value))
  // This only gates presentation. Each preview still verifies its own access.
  const unlocked = computed(() => browser.trust.value === 'automatic' && !browser.pending.value)
  const context = { account, browser, info, unlocked, now: useClock(30_000), ...summary }
  provide(key, context)
  return context
}

export function useOverview() {
  const context = inject(key)
  if (!context) throw new Error('Overview tiles require the Overview page')
  return context
}
