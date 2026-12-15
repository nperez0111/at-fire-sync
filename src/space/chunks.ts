import { createHash, randomBytes } from 'node:crypto'
import { check } from '../core/validation.ts'
import type { ChunkIO } from './tree.ts'

export const chunkBytes = 48000
const cache = new Map<string, string>()
let cached = 0

// Keep only verified immutable strings. Each reader gets a fresh Buffer.
function remember(key: string, content: string) {
  cached -= cache.get(key)?.length ?? 0
  cache.delete(key)
  cache.set(key, content)
  cached += content.length
  while (cached > 48 * 1024 * 1024 || cache.size > 4096) {
    const oldest = cache.keys().next().value!
    cached -= cache.get(oldest)!.length
    cache.delete(oldest)
  }
}

export function checkRef(ref: string) {
  check(typeof ref === 'string' && /^[\w-]{43}-[\w-]{22}$/.test(ref), 503)
}

function digest(raw: Buffer) {
  return createHash('sha256').update(raw).digest('base64url')
}

export class Chunks implements ChunkIO {
  readonly checkRef = checkRef
  readonly added = new Map<string, string>()
  readonly retired = new Set<string>()
  private readonly pending = new Map<string, Promise<string>>()
  private readonly waiting: (() => void)[] = []
  private active = 0
  private readonly fetch: (ref: string) => Promise<any>
  private readonly namespace?: string
  private readonly allocate: () => string

  constructor(
    fetch: (ref: string) => Promise<any>,
    namespace?: string,
    allocate = () => randomBytes(16).toString('base64url'),
  ) {
    this.fetch = fetch
    this.namespace = namespace
    this.allocate = allocate
  }

  // All trees and payloads in one open share the same six cold GET slots.
  private async load(ref: string) {
    if (this.active < 6) this.active++
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
    try {
      const content = (await this.fetch(ref))?.content
      check(typeof content === 'string' && content.length > 0 && content.length <= 64000, 503)
      const raw = Buffer.from(content, 'base64')
      check(raw.toString('base64') === content && digest(raw) === ref.slice(0, 43), 503)
      return content
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active--
    }
  }

  async get(ref: string) {
    checkRef(ref)
    if (this.added.has(ref)) return Buffer.from(this.added.get(ref)!, 'base64')
    const key = this.namespace && this.namespace + ref
    let content = key && cache.get(key)
    if (!content) {
      let request = this.pending.get(ref)
      if (!request) {
        request = this.load(ref).finally(() => this.pending.delete(ref))
        this.pending.set(ref, request)
      }
      content = await request
    }
    if (key) remember(key, content)
    return Buffer.from(content, 'base64')
  }

  put(raw: Buffer) {
    check(raw.length > 0 && raw.length <= chunkBytes, 413)
    const ref = `${digest(raw)}-${this.allocate()}`
    checkRef(ref)
    check(!this.added.has(ref) && !this.retired.has(ref), 503)
    this.added.set(ref, raw.toString('base64'))
    return ref
  }

  retire(ref: string) {
    checkRef(ref)
    if (!this.added.delete(ref)) this.retired.add(ref)
  }

  remember() {
    if (this.namespace)
      for (const [ref, content] of this.added) remember(this.namespace + ref, content)
  }
}
