import { shallowRef } from 'vue'
import type { PreparedUnlock } from '../../src/client/library-unlock'

type Invalidate = (message: string) => void
type AfterWrite = (write: Promise<void>) => Promise<void>

export function useUnlockedCollection<T extends object>(
  load: (prepared: PreparedUnlock, signal: AbortSignal, invalidate: Invalidate) => Promise<T>,
  writes?: {
    refreshError: new () => Error
    bind: (session: T, afterWrite: AfterWrite) => Partial<T>
  },
) {
  const view = shallowRef<T>()

  async function open(prepared: PreparedUnlock, signal: AbortSignal, invalidate: Invalidate) {
    async function refresh() {
      signal.throwIfAborted()
      const session = await load(prepared, signal, (message) => {
        if (!signal.aborted) invalidate(message)
      })
      signal.throwIfAborted()
      if (!writes) {
        view.value = session
        return
      }
      const actions = writes.bind(session, async (write) => {
        await write
        try {
          await refresh()
        } catch {
          signal.throwIfAborted()
          throw new writes.refreshError()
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
