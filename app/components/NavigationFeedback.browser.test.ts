import { createApp, nextTick, ref } from 'vue'
import { expect, test, vi } from 'vitest'
import NavigationFeedback from './NavigationFeedback.vue'

test('announces changed titles and clears slow navigation feedback on cancellation', async () => {
  const message = ref('Overview')
  const isLoading = ref(false)
  vi.stubGlobal('useRouteAnnouncer', () => ({ message }))
  vi.stubGlobal('useLoadingIndicator', () => ({ isLoading }))
  const root = document.createElement('div')
  const app = createApp(NavigationFeedback)
  try {
    app.mount(root)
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
    message.value = 'Firefox bookmarks'
    await nextTick()
    expect(status.textContent).toBe('Firefox bookmarks')
    message.value = 'Zen Spaces'
    await nextTick()
    expect(status.textContent).toBe('Zen Spaces')
    expect(root.querySelector('[style]')).toBeNull()
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})
