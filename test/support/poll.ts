import { vi } from 'vitest'

// Check immediately, then retry short UI updates without waiting a full 50 ms.
export function poll<T>(check: () => T, options: { timeout?: number } = {}) {
  return vi.waitFor(check, { interval: 8, ...options })
}
