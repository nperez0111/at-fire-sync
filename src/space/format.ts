import { Failure } from '../core/validation.ts'

export class UnsupportedFormat extends Failure {
  constructor() {
    super(409)
  }
}

// An incompatible head is not an empty Space. A missing or malformed
// format still goes through ordinary record validation.
export function checkFormat(head: { format?: unknown }) {
  if (typeof head.format === 'number' && head.format !== 3) throw new UnsupportedFormat()
}
