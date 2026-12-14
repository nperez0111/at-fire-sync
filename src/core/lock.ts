import { check } from './validation.ts'
const pending = new Map<string, Promise<unknown>>()
const queued = new Map<string, number>()
export async function locked<T>(key: string, fn: () => T | PromiseLike<T>): Promise<T> {
  const count = queued.get(key) || 0
  check(count < 12, 429)
  queued.set(key, count + 1)
  const task = (pending.get(key) ?? Promise.resolve()).then(
    () => fn(),
    () => fn(),
  )
  pending.set(key, task)
  try {
    return await task
  } finally {
    if (pending.get(key) === task) pending.delete(key)
    const left = queued.get(key)! - 1
    if (left) queued.set(key, left)
    else queued.delete(key)
  }
}
