import { check, html, type Reply } from '../core/shared.ts'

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

export function render(content: string, path = '', status = 200, options?: { dashboard: boolean }) {
  const reply = new ProtocolReply()
  reply.statusCode = status
  html(reply, content, path, options?.dashboard)
  return reply.response()
}

export async function readBody(request: Request, storage = false) {
  if (!request.body) return ''
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.body) {
    size += chunk.byteLength
    check(size <= (storage ? 2700000 : 65536), 413)
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString()
}
