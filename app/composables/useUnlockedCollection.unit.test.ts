import { expect, test, vi } from 'vitest'
import type { PreparedUnlock } from '../../src/client/library-unlock'
import {
  CollectionRefreshError,
  useCollectionPage,
  useUnlockedCollection,
} from './useUnlockedCollection'

test('the screen and data load together only on unlock and a lock cancels publication', async () => {
  const pending = Promise.withResolvers<{ default: object }>()
  const component = vi.fn(() => pending.promise)
  const load = vi.fn(async () => ({ records: [] }))
  const { session, screen } = useCollectionPage(component, load)
  expect(component).not.toHaveBeenCalled()
  const controller = new AbortController()
  const opening = session.open({} as PreparedUnlock, controller.signal, vi.fn())
  expect(component).toHaveBeenCalledOnce()
  expect(load).toHaveBeenCalledOnce()
  controller.abort()
  session.lock()
  pending.resolve({ default: {} })
  await expect(opening).rejects.toMatchObject({ name: 'AbortError' })
  expect(session.view.value).toBeUndefined()
  await session.open({} as PreparedUnlock, new AbortController().signal, vi.fn())
  expect(screen.value).toBeDefined()
  expect(session.view.value).toEqual({ records: [] })
  expect(component).toHaveBeenCalledOnce()
})

function fixture() {
  const controller = new AbortController()
  const invalidate = vi.fn()
  const save = vi.fn(async () => {})
  const load = vi.fn(
    async (_key: PreparedUnlock, _signal: AbortSignal, lock: (message: string) => void) => ({
      save: () => save(),
      lock,
    }),
  )
  const session = useUnlockedCollection(load, (current, afterWrite) => ({
    save: () => afterWrite(current.save()),
  }))
  const open = () => session.open({} as PreparedUnlock, controller.signal, invalidate)
  return { ...session, open, controller, invalidate, load, save }
}

test('each successful write refreshes the session and binds the new actions', async () => {
  const { open, load, view } = fixture()
  await open()
  const secondSave = vi.fn(async () => {})
  load.mockResolvedValueOnce({ save: secondSave, lock: vi.fn() })
  await view.value!.save()
  await view.value!.save()
  expect(secondSave).toHaveBeenCalledOnce()
  expect(load).toHaveBeenCalledTimes(3)
})

test('only a failed reload after a successful write reports a refresh error', async () => {
  const { open, load, view, save } = fixture()
  const failure = new Error()
  load.mockRejectedValueOnce(failure)
  await expect(open()).rejects.toBe(failure)
  await open()
  save.mockRejectedValueOnce(failure)
  await expect(view.value!.save()).rejects.toBe(failure)
  expect(load).toHaveBeenCalledTimes(2)
  load.mockRejectedValueOnce(failure)
  await expect(view.value!.save()).rejects.toBeInstanceOf(CollectionRefreshError)
})

test('a late refresh cannot publish or invalidate after lock', async () => {
  const { open, load, view, controller, invalidate, lock, save } = fixture()
  await open()
  const started = Promise.withResolvers<void>()
  const refresh = Promise.withResolvers<Awaited<ReturnType<typeof load>>>()
  load.mockImplementationOnce(async (_, __, unauthorized) => {
    started.resolve()
    const result = await refresh.promise
    unauthorized('expired')
    return result
  })
  const writing = view.value!.save()
  await started.promise
  controller.abort()
  lock()
  refresh.resolve({ save, lock: vi.fn() })
  await expect(writing).rejects.toBe(controller.signal.reason)
  expect(view.value).toBeUndefined()
  expect(invalidate).not.toHaveBeenCalled()
})
