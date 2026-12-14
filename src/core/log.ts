import { readFileSync } from 'node:fs'

// Keep the event vocabulary closed. Never accept free-form URLs, errors or identifiers.
type Event =
  | {
      event: 'dashboard'
      session_ms: number
      duration_ms: number
      restore_ms: number
      data_ms: number
      render_ms: number
    }
  | { event: 'request'; area: 'storage' | 'account'; status: number; duration_ms: number }
  | {
      event: 'space'
      operation: 'read' | 'write'
      auth_ms: number
      diagnostics_ms: number
      queue_ms: number
      restore_ms: number
      snapshot_ms: number
      publish_ms: number
      calls: number
      read_bytes: number
      written_bytes: number
      duration_ms: number
      status: number
    }
  | { event: 'diagnostics_failed' | 'export_failed' }

const pending: Event[] = []
let flushing = false

export function log(event: Event) {
  if (process.env.NODE_ENV === 'test') return
  console.log(JSON.stringify({ service: 'at-fire-sync', ...event }))
  if (process.env.OPENOBSERVE_URL && pending.length < 500) pending.push(event)
}

async function flush() {
  if (flushing || !pending.length) return
  flushing = true
  const events = pending.splice(0, 100)
  try {
    const url = new URL(process.env.OPENOBSERVE_URL!)
    if (url.protocol !== 'https:' || url.username || url.password) throw Error()
    const auth = readFileSync(process.env.OPENOBSERVE_AUTH_FILE!, 'utf8').trim()
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
      headers: {
        authorization: 'Basic ' + Buffer.from(auth).toString('base64'),
        'content-type': 'application/json',
      },
      body: JSON.stringify(events.map((event) => ({ service: 'at-fire-sync', ...event }))),
    })
    if (
      !response.ok ||
      !(await response.json()).status?.every((s: { failed: number }) => s.failed === 0)
    )
      throw Error()
  } catch {
    console.error(JSON.stringify({ service: 'at-fire-sync', event: 'export_failed' }))
  } finally {
    flushing = false
  }
}

if (process.env.OPENOBSERVE_URL) setInterval(flush, 5000).unref()
