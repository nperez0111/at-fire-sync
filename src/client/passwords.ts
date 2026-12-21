import { SyncConflictError } from '../../packages/client/index.ts'
import { commitEncrypted } from '../../packages/client/batch.ts'
import { fitsEncryptedPayload } from '../../packages/client/crypto.ts'
import { parseInspectorJson } from '../../packages/client/inspector-json.ts'
import { passwordFormat } from '../../packages/client/records.ts'
import { openCollection } from './collections/access.ts'
import type { PreparedUnlock } from './library-unlock.ts'

export class PasswordRefreshError extends Error {}

export type Login = {
  id: string
  site: string
  origin: string
  realm?: string | null
  username: string
  password: string
  created: number
  changed: number
  used: number
  uses?: number
}

function date(value: unknown) {
  return typeof value === 'number' && value > 0 && value <= 8.64e15 ? value : 0
}

export function readLogin(id: string, value: Record<string, unknown>): Login | undefined {
  const login = passwordFormat.decode(value)
  if (login.kind === 'deleted') return
  if (login.kind !== 'password' || id !== value.id || (value.deleted ?? false) !== false)
    throw new Error('Unsupported login')
  const url = new URL(login.hostname)
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid site')
  return {
    id,
    site: url.host,
    origin: url.origin,
    realm: login.httpRealm,
    username: login.username,
    password: login.password,
    created: date(value.timeCreated),
    changed: date(value.timePasswordChanged),
    used: date(value.timeLastUsed),
    uses:
      typeof value.timesUsed === 'number' &&
      Number.isSafeInteger(value.timesUsed) &&
      value.timesUsed >= 0
        ? value.timesUsed
        : undefined,
  }
}

export async function openPasswords(
  prepared: PreparedUnlock,
  signal: AbortSignal,
  lock: (message: string) => void,
) {
  const { snapshot, keys } = await openCollection(
    prepared,
    'passwords',
    signal,
    lock,
    'Sync Firefox first, then reopen Passwords.',
  )
  const originals = new Map<string, Record<string, unknown>>()
  const logins: Login[] = []
  let skipped = 0
  let cursor: string | undefined
  do {
    const page = await snapshot.page('passwords', { cursor, limit: 25, signal })
    await Promise.all(
      page.items.map(async (row) => {
        try {
          const value = await keys.decrypt('passwords', row, parseInspectorJson)
          if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
          const raw = value as Record<string, unknown>
          const login = readLogin(row.id, raw)
          if (login) {
            originals.set(row.id, raw)
            logins.push(login)
          }
        } catch {
          skipped++
        }
      }),
    )
    signal.throwIfAborted()
    cursor = page.next
  } while (cursor)

  return {
    logins,
    skipped,
    async save(id: string, username: string, password: string) {
      signal.throwIfAborted()
      const previous = originals.get(id)
      if (!previous) throw new Error('Unknown login')
      const draft = { ...passwordFormat.merge({ username, password }, previous), id }
      if (!fitsEncryptedPayload(draft)) throw new Error('Login too large')
      const result = await commitEncrypted(snapshot, keys, 'passwords', [draft], { signal })
      signal.throwIfAborted()
      if (result.status === 'conflict') throw new SyncConflictError()
      if (result.status !== 'committed') throw new Error('Save unconfirmed')
      originals.clear()
    },
  }
}
