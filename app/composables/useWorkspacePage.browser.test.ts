import { afterEach, expect, test, vi } from 'vitest'
import { poll } from '../../test/support/poll'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createApp, nextTick } from 'vue'
import Retry from '../components/workspace/Retry.vue'
import { guardWorkspacePages, useWorkspacePage } from './useWorkspacePage'

const account = { did: 'did:example:alice', binding: 'session', name: 'alice.example' }
const overview = { ...account, devices: [], linked: true, welcome: false, status: {} }

afterEach(() => {
  vi.unstubAllGlobals()
})

async function workspace(start = '/settings') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:library(bookmarks|zen)', component: {} },
      { path: '/settings', component: {} },
      { path: '/settings/clients', component: {} },
    ],
  })
  await router.push(start)
  vi.stubGlobal('useRouter', () => router)
  vi.stubGlobal('useNuxtApp', () => ({ isHydrating: false }))
  const fallback = vi.fn(() => false as const)
  const fetch = vi.fn(async (path: string, _init: RequestInit) =>
    Response.json(path === '/api/settings' ? overview : account),
  )
  vi.stubGlobal('fetch', fetch)
  return { router, fetch, fallback }
}

test('hydration uses the initial notice once; history traversal fetches new models', async () => {
  const { router, fetch } = await workspace()
  const initial = { ...overview, welcome: true }
  vi.stubGlobal('usePageData', async () => initial)
  const app = { isHydrating: true, hook: vi.fn() }
  vi.stubGlobal('useNuxtApp', () => app)
  expect(await useWorkspacePage('/api/settings')).toBe(initial)
  expect(app.hook).toHaveBeenCalledWith('app:manifest:update', expect.any(Function))
  app.isHydrating = false
  expect(fetch).not.toHaveBeenCalled()
  await router.push('/bookmarks')
  expect(await useWorkspacePage('/api/bookmarks')).toEqual(account)
  await router.push('/zen')
  expect(fetch).toHaveBeenCalledTimes(1)
  await router.push('/settings')
  expect(await useWorkspacePage('/api/settings')).toMatchObject({ welcome: false })
  router.back()
  await poll(() => expect(router.currentRoute.value.path).toBe('/zen'))
  expect(await useWorkspacePage('/api/zen')).toEqual(account)
  fetch.mockResolvedValueOnce(Response.json({ ...overview, name: 'updated.example' }))
  router.forward()
  await poll(() => expect(router.currentRoute.value.path).toBe('/settings'))
  expect(await useWorkspacePage('/api/settings')).toMatchObject({ name: 'updated.example' })
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/bookmarks',
    '/api/settings',
    '/api/zen',
    '/api/settings',
  ])
  for (const [path, init] of fetch.mock.calls) {
    if (path === '/api/settings')
      expect(new Headers(init.headers).get('x-account-binding')).toBe(account.binding)
  }
})

test('after a deployment only the new document can consume the Overview notice', async () => {
  const { router, fetch, fallback } = await workspace('/bookmarks')
  const markOutdated = guardWorkspacePages(router, account, fallback)
  markOutdated()
  await router.push('/settings')
  expect(fallback).toHaveBeenCalledWith('/settings')
  expect(fetch).not.toHaveBeenCalled()
  expect(router.currentRoute.value.path).toBe('/bookmarks')
})

test('a 429 replaces account data without another request, including Back and Forward', async () => {
  const { router, fetch, fallback } = await workspace()
  guardWorkspacePages(router, account, fallback)
  const limited = Response.json(account, { status: 429, headers: { 'Retry-After': '12' } })
  fetch.mockResolvedValueOnce(limited)
  await router.push('/zen')
  expect(await useWorkspacePage('/api/zen')).toEqual({ retryAfter: 12 })
  expect(limited.bodyUsed).toBe(false)
  fetch.mockResolvedValueOnce(new Response(null, { status: 429 }))
  router.back()
  await poll(() => expect(router.currentRoute.value.path).toBe('/settings'))
  expect(await useWorkspacePage('/api/settings')).toEqual({ retryAfter: 10 })
  router.forward()
  await poll(() => expect(router.currentRoute.value.path).toBe('/zen'))
  expect(await useWorkspacePage('/api/zen')).toEqual(account)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(fallback).not.toHaveBeenCalled()
})

test('the retry screen announces the delay and enables manual retry only after it expires', async () => {
  vi.useFakeTimers()
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp(Retry, { seconds: 10 })
  try {
    app.mount(container)
    expect(document.activeElement).toBe(container.querySelector('h1'))
    const status = container.querySelector('[role="status"]')!
    const button = container.querySelector('button')!
    expect(status.textContent).toContain('10 seconds')
    vi.advanceTimersByTime(9999)
    await nextTick()
    expect(button.disabled).toBe(true)
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(status.textContent).toContain('try again now')
    expect(button.disabled).toBe(false)
  } finally {
    app.unmount()
    container.remove()
    vi.useRealTimers()
  }
})

test('a stale Overview session reloads the document before reading the model', async () => {
  const { router, fetch, fallback } = await workspace('/zen')
  guardWorkspacePages(router, account, fallback)
  const rejected = Response.json(overview, { status: 403 })
  fetch.mockResolvedValueOnce(rejected)
  await router.push('/settings')
  expect(new Headers(fetch.mock.calls[0][1].headers).get('x-account-binding')).toBe(account.binding)
  expect(rejected.bodyUsed).toBe(false)
  expect(fallback).toHaveBeenCalledWith('/settings')
  expect(router.currentRoute.value.path).toBe('/zen')
})

test('a late failure from a superseded request cannot redirect the next page', async () => {
  const { router, fetch, fallback } = await workspace()
  guardWorkspacePages(router, account, fallback)
  const delayed = Promise.withResolvers<Response>()
  fetch.mockReturnValueOnce(delayed.promise)
  const first = router.push('/zen')
  await poll(() => expect(fetch).toHaveBeenCalledOnce())
  await router.push('/bookmarks')
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  delayed.resolve(Response.json({ redirect: '/signin' }))
  await first
  expect(fallback).not.toHaveBeenCalled()
  expect(await useWorkspacePage('/api/bookmarks')).toEqual(account)
})

test('invalid arrivals reload the intended document without exposing the returned account', async () => {
  const { router, fetch, fallback } = await workspace('/bookmarks')
  guardWorkspacePages(router, account, fallback)
  for (const response of [
    Response.json({ ...overview, did: 'did:example:bob' }),
    Response.json({ ...overview, binding: 'other' }),
    Response.json({ ...overview, retryAfter: 10 }),
    Response.json({ redirect: '/signin' }),
    Response.json(account),
    new Response(null, { status: 503 }),
    new Response('invalid'),
  ]) {
    fetch.mockResolvedValueOnce(response)
    await router.push('/settings')
    expect(router.currentRoute.value.path).toBe('/bookmarks')
    expect(fallback).toHaveBeenCalledWith('/settings')
    fallback.mockClear()
  }
})

test('demo and clients stay outside workspace navigation', async () => {
  const { router, fetch, fallback } = await workspace()
  guardWorkspacePages(router, account, fallback)
  for (const path of ['/bookmarks?demo', '/settings/clients']) {
    await router.push(path)
    expect(fallback).toHaveBeenCalledWith(path)
  }
  expect(fetch).not.toHaveBeenCalled()
})
