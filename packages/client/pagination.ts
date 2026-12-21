import type { ScanOptions } from './types.js'

// Each open snapshot owns its cursors. Only the suffix is transport-specific.
export function pagination(check: (valid: unknown) => void) {
  const scope = crypto.randomUUID()
  return (name: string, { limit = 100, after, cursor, signal }: ScanOptions = {}) => {
    check(Number.isSafeInteger(limit) && limit > 0)
    if (after !== undefined)
      check(Number.isFinite(after) && after >= 0 && after <= Number.MAX_SAFE_INTEGER)
    const prefix = `${scope}:${name}:${after ?? ''}:`
    if (cursor !== undefined) check(cursor.startsWith(prefix))
    return { limit: Math.min(limit, 100), after, cursor, prefix, signal }
  }
}
