import { check } from '../core/validation.ts'
import { type Reply } from './context.ts'

// SyncStorage needs exact protocol status codes, headers and non-JSON response bodies.
export class ProtocolReply implements Reply {
  statusCode = 200
  headersSent = false
  headers = new Headers({ 'content-type': 'application/json' })
  private body?: string | ReadableStream<Uint8Array>
  constructor(readonly signal?: AbortSignal) {}
  setHeader(name: string, value: string | number) {
    this.headers.set(name, String(value))
  }
  writeHead(status: number, headers: Record<string, string>) {
    this.statusCode = status
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value)
  }
  end(body?: string | ReadableStream<Uint8Array>) {
    this.headersSent = true
    this.body = body
  }
  async discard() {
    // An abort may have already errored the stream and released its spool.
    if (this.body instanceof ReadableStream) await this.body.cancel().catch(() => {})
  }
  response(result?: unknown) {
    const body = this.headersSent ? this.body : JSON.stringify(result)
    return new Response([204, 304].includes(this.statusCode) ? null : body, {
      status: this.statusCode,
      headers: this.headers,
    })
  }
}

export async function readBody(request: Request, storage = false, accountLimit = 65536) {
  if (!request.body) return ''
  const limit = storage ? 2700000 : accountLimit
  // Keep memory proportional to bytes, even for one-byte upload chunks.
  let bytes = Buffer.alloc(0)
  let size = 0
  for await (const chunk of request.body) {
    const end = size + chunk.byteLength
    check(end <= limit, 413)
    if (end > bytes.length) {
      const next = Buffer.alloc(Math.min(limit, Math.max(end, bytes.length * 2)))
      bytes.copy(next)
      bytes = next
    }
    bytes.set(chunk, size)
    size = end
  }
  return bytes.toString('utf8', 0, size)
}
