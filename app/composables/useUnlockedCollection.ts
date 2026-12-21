import { shallowRef } from 'vue'
import type { PreparedUnlock } from '../../src/client/library-unlock'

type Invalidate = (message: string) => void
type AfterWrite = (write: Promise<void>) => Promise<void>
type Load<T> = (prepared: PreparedUnlock, signal: AbortSignal, invalidate: Invalidate) => Promise<T>
type BindWrites<T> = (session: T, afterWrite: AfterWrite) => Partial<T>

// Fetch the view alongside the first collection read. Keep the unlock panel
// mounted until both succeed, so a failed chunk can be retried like a failed read.
export function useCollectionPage<T extends object, C extends object>(
  component: () => Promise<{ default: C }>,
  load: Load<T>,
  bindWrites?: BindWrites<T>,
) {
  const screen = shallowRef<C>()
  const session = useUnlockedCollection<T>(async (...args) => {
    if (screen.value) return load(...args)
    const [module, data] = await Promise.all([component(), load(...args)])
    screen.value = module.default
    return data
  }, bindWrites)
  return { screen, session }
}

// Only the view reload failed. Retrying the write could apply it twice.
export class CollectionRefreshError extends Error {}

export function useUnlockedCollection<T extends object>(load: Load<T>, bindWrites?: BindWrites<T>) {
  const view = shallowRef<T>()

  async function open(prepared: PreparedUnlock, signal: AbortSignal, invalidate: Invalidate) {
    async function refresh() {
      signal.throwIfAborted()
      const session = await load(prepared, signal, (message) => {
        if (!signal.aborted) invalidate(message)
      })
      signal.throwIfAborted()
      if (!bindWrites) {
        view.value = session
        return
      }
      const actions = bindWrites(session, async (write) => {
        await write
        try {
          await refresh()
        } catch {
          signal.throwIfAborted()
          throw new CollectionRefreshError()
        }
      })
      view.value = { ...session, ...actions }
    }
    await refresh()
  }

  function lock() {
    view.value = undefined
  }

  return { view, open, lock }
}
