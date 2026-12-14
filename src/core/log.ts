import { readFileSync } from 'node:fs'
import { configureSync, getLogger, type LogRecord } from '@logtape/logtape'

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
  | {
      event: 'sqlite'
      operations: number
      failures: number
      total_ms: number
      max_ms: number
      db_bytes: number
      wal_bytes: number
    }
  | { event: 'diagnostics_failed' | 'export_failed' | 'sqlite_maintenance_failed' }

const service = 'at-fire-sync'
const pending: object[] = []
let flushing = false

// Only forward our typed payload, never ambient logger context or exception details.
function write(record: LogRecord) {
  const event = record.properties.payload as Event
  if (!event) return
  const entry = {
    timestamp: new Date(record.timestamp).toISOString(),
    level: record.level,
    service,
    ...event,
  }
  console.log(JSON.stringify(entry))
  if (event.event !== 'export_failed' && process.env.OPENOBSERVE_URL && pending.length < 500)
    pending.push(entry)
}

if (process.env.NODE_ENV !== 'test')
  configureSync({
    sinks: { events: write },
    loggers: [
      { category: service, sinks: ['events'], lowestLevel: 'info' },
      { category: ['logtape', 'meta'], sinks: [] },
    ],
  })

const logger = getLogger(service)
export function log(event: Event) {
  if (process.env.NODE_ENV === 'test') return
  const level =
    event.event.endsWith('_failed') || ('status' in event && event.status >= 500)
      ? 'error'
      : event.event === 'sqlite' &&
          (event.failures || event.max_ms >= 100 || event.wal_bytes >= 64 * 1024 * 1024)
        ? 'warning'
        : 'info'
  logger[level](event.event, { payload: event })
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
      body: JSON.stringify(events),
    })
    if (
      !response.ok ||
      !(await response.json()).status?.every((s: { failed: number }) => s.failed === 0)
    )
      throw Error()
  } catch {
    log({ event: 'export_failed' })
  } finally {
    flushing = false
  }
}

if (process.env.OPENOBSERVE_URL) setInterval(flush, 5000).unref()
