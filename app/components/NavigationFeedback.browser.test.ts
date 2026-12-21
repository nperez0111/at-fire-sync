import { nextTick, ref } from 'vue'
import { expect, onTestFinished, test, vi } from 'vitest'
import { mountBrowser } from '../../test/support/mount-browser'
import NavigationFeedback from './NavigationFeedback.vue'

test('announces changed titles and clears slow navigation feedback on cancellation', async () => {
  const message = ref('Overview')
  const isLoading = ref(false)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  vi.stubGlobal('useRouteAnnouncer', () => ({ message }))
  vi.stubGlobal('useLoadingIndicator', () => ({ isLoading }))
  const root = mountBrowser(NavigationFeedback)
  const status = root.querySelector('[role="status"]')!
  expect(status.textContent).toBe('')
  expect(root.querySelector('.navigation-progress')).toBeNull()
  isLoading.value = true
  await nextTick()
  expect(root.querySelector('.navigation-progress')).toBeTruthy()
  isLoading.value = false
  await nextTick()
  expect(root.querySelector('.navigation-progress')).toBeNull()
  expect(status.textContent).toBe('')
  for (const title of ['Firefox bookmarks', 'Zen Spaces']) {
    message.value = title
    await nextTick()
    expect(status.textContent).toBe(title)
  }
  expect(root.querySelector('[style]')).toBeNull()
})
