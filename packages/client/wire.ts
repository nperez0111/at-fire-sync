import type { StoredRecord } from './types.js'

// Shared Sync wire constraints. URL paths and encrypted collections impose
// additional restrictions on names at their respective boundaries.
export const collectionPattern = /^[\w.-]{1,32}$/
export const idPattern = /^[ -~]{1,64}$/
export const payloadLimit = 262144

export function isRecordId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value)
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function checkStorage(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid Sync storage data')
}

export function storedRecord(value: unknown): StoredRecord {
  checkStorage(isObject(value))
  const { id, modified, sortindex, payload } = value
  checkStorage(isRecordId(id) && timestamp(modified) && typeof payload === 'string')
  if (sortindex === undefined) return { id, modified, payload }
  checkStorage(typeof sortindex === 'number' && Number.isSafeInteger(sortindex))
  return { id, modified, payload, sortindex }
}

export function decodeBase64(text: string, check: (valid: boolean) => void) {
  const binary = atob(text)
  // atob also accepts whitespace, missing padding and noncanonical trailing bits.
  check(btoa(binary) === text)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}
