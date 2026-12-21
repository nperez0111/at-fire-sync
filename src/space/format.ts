import { check, Failure } from '../core/validation.ts'

export class UnsupportedFormat extends Failure {
  constructor() {
    super(409)
  }
}

export function checkFormat(head: { format?: unknown }) {
  const { format } = head
  check(typeof format === 'number' && Number.isSafeInteger(format) && format > 0, 503)
  if (format !== 3) throw new UnsupportedFormat()
}
