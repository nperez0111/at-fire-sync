import { check } from '../core/validation.ts'
import { type Reply } from './context.ts'

// SyncStorage needs exact protocol status codes, headers and non-JSON response bodies.
export class ProtocolReply implements Reply {
  statusCode = 200
  headersSent = false
  headers = new Headers({ 'content-type': 'application/json' })
  private body?: string
  setHeader(name: string, value: string | number) {
    this.headers.set(name, String(value))
  }
  writeHead(status: number, headers: Record<string, string>) {
    this.statusCode = status
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value)
  }
  end(body?: string) {
    this.headersSent = true
    this.body = body
  }
  response(result?: unknown) {
    const body = this.headersSent ? this.body : JSON.stringify(result)
    return new Response([204, 304].includes(this.statusCode) ? null : body, {
      status: this.statusCode,
      headers: this.headers,
    })
  }
}

export async function readBody(request: Request, storage = false) {
  if (!request.body) return ''
  const limit = storage ? 2700000 : 65536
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
