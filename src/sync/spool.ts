import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { check, Failure } from '../core/validation.ts'

type Row = { rank: number; id: string; body: string }
let active = 0

// Keep small replies in memory. An empty SQLite filename gives each larger
// reply a private, delete-on-close temporary file. The primary key is also
// the external sort: no separate ORDER BY work file or in-memory merge.
export class Spool {
  private rows: Row[] = []
  private bytes = 0
  private db?: DatabaseSync
  private insert?: StatementSync
  count = 0

  add(body: string, rank = -this.count, id = '') {
    this.count++
    this.bytes += Buffer.byteLength(body)
    if (!this.db && this.bytes <= 256 * 1024 && this.count <= 2048) {
      this.rows.push({ rank, id, body })
      return
    }
    if (!this.insert) {
      // Include replies still draining after the account lock is released.
      check(active < 8, 503)
      const db = (this.db = new DatabaseSync(''))
      active++
      db.exec(`PRAGMA page_size=4096;
        PRAGMA max_page_count=262144;
        PRAGMA cache_size=-512;
        PRAGMA journal_mode=OFF;
        CREATE TABLE records(rank INTEGER, id TEXT, body TEXT, PRIMARY KEY(rank,id)) WITHOUT ROWID;
        BEGIN`)
      this.insert = db.prepare('INSERT INTO records VALUES (?,?,?)')
      for (const row of this.rows) this.insert.run(row.rank, row.id, row.body)
      this.rows = []
    }
    this.insert.run(rank, id, body)
  }

  close() {
    if (!this.db) return
    active--
    this.db.close()
    this.db = undefined
    this.insert = undefined
  }

  body(offset: number, count: number, lines: boolean, signal?: AbortSignal) {
    const format = (body: string, i: number) =>
      lines ? body + '\n' : (i ? ',' : '[') + body + (i + 1 === count ? ']' : '')
    if (!this.db || !count) {
      this.close()
      if (!count) return lines ? '' : '[]'
      return this.rows
        .sort((a, b) => b.rank - a.rank || (a.id < b.id ? 1 : -1))
        .slice(offset, offset + count)
        .map((row, i) => format(row.body, i))
        .join('')
    }
    this.db.exec('COMMIT')
    const rows = this.db
      .prepare('SELECT body FROM records ORDER BY rank DESC, id DESC LIMIT ? OFFSET ?')
      .iterate(count, offset)
    let index = 0
    let timer: NodeJS.Timeout
    let controller: ReadableStreamDefaultController<Uint8Array>
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      this.close()
    }
    const abort = () => {
      controller.error(new Failure(503))
      finish()
    }
    return new ReadableStream<Uint8Array>({
      start(stream) {
        controller = stream
        // Some HTTP adapters drop an unused response without cancelling it.
        timer = setTimeout(abort, 60000).unref()
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) abort()
      },
      pull(stream) {
        try {
          let chunk = ''
          while (index < count && chunk.length < 65536) {
            const row = rows.next()
            check(!row.done && typeof row.value.body === 'string', 503)
            chunk += format(row.value.body, index++)
          }
          stream.enqueue(Buffer.from(chunk))
          if (index === count) {
            stream.close()
            finish()
          } else timer.refresh()
        } catch (error) {
          finish()
          throw error
        }
      },
      cancel: finish,
    })
  }
}
