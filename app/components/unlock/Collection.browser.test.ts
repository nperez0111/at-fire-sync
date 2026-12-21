import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, Suspense } from 'vue'
import { forgetBrowser } from '../../../src/client/browser-access'
import { derive } from '../../../src/client/keys.js'
import { notifyLock } from '../../../src/client/library-trust'
import { poll } from '../../../test/support/poll'
import HistoryPage from '../../pages/history.vue'

vi.mock('../workspace/Shell.vue', () => ({
  default: {
    props: ['unlockMode'],
    inheritAttrs: false,
    setup(props: { unlockMode?: string }, { slots }: { slots: { default: () => [] } }) {
      return () => h('main', { 'data-mode': props.unlockMode }, slots.default())
    },
  },
}))

vi.mock('../../../src/client/history-source', () => ({
  openHistory: async (_prepared: unknown, signal: AbortSignal) => ({
    signal,
    page: async () => ({ records: [] }),
    first: {
      records: [
        {
          id: 'one',
          value: {
            id: 'one',
            title: 'Private visit',
            histUri: 'https://visit.example/',
            visits: [{ date: Date.now() * 1000, type: 1 }],
          },
        },
      ],
    },
  }),
}))

test.each(['trusted', 'temporary'])(
  'History exposes %s access only while mounted',
  async (mode) => {
    const key = '1700000000000-' + 'A'.repeat(86)
    const { kid } = await derive(key.match(/^(\d+)-(.+)$/))
    const did = `did:plc:${crypto.randomUUID()}`
    const binding = 'session'
    if (mode === 'temporary') vi.stubGlobal('indexedDB', undefined)
    vi.stubGlobal('usePageData', async () => ({
      did,
      binding,
      keyId: kid,
      trustBinding: 'link',
      name: 'test.example',
    }))
    vi.stubGlobal('fetch', async (path: string) =>
      path === '/passkey/load'
        ? Response.json({ did, entries: [] })
        : new Response(null, { status: 204 }),
    )
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(Suspense, null, { default: () => h(HistoryPage) }) })
    try {
      app.mount(root)
      await poll(() =>
        expect(root.querySelector<HTMLInputElement>('#backup')?.readOnly).toBe(false),
      )
      root.querySelector<HTMLInputElement>('#backup')!.value = key
      await page.getByRole('button', { name: 'Continue' }).click()
      await poll(() => expect(root.textContent).toContain('Private visit'))
      expect(root.querySelector('main')?.dataset.mode).toBe(mode)
      notifyLock({ did, binding, forget: false })
      await poll(() => expect(root.textContent).not.toContain('Private visit'))
      expect(root.querySelector('main')?.dataset.mode).toBeUndefined()
    } finally {
      app.unmount()
      root.remove()
      vi.unstubAllGlobals()
      await forgetBrowser(did)
    }
  },
)
