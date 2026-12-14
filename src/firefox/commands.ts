import { deviceGrant } from '../account/registry.ts'
import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import { type Context } from '../http/context.ts'
import { requireDevice } from './api.ts'
import { commandPrefix } from './command-keys.ts'
import { deviceId } from './devices.ts'

// FxA pushbox caps TTLs at 28 days. Keep a bounded replay window as well:
// polls aren't acknowledgments, so successful delivery doesn't remove a message.
const maxTTL = 28 * 86400
const windowSize = 256
const isDevice = (id: unknown) => typeof id === 'string' && /^[\w-]{32}$/.test(id)
const isObject = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)

function deviceError(errno: 123 | 157) {
  const message = errno === 123 ? 'Unknown device' : 'Unavailable device command.'
  return Response.json({ code: 400, errno, error: 'Bad Request', message }, { status: 400 })
}

// Fixed-width decimal suffixes let SQLite page by index using the kv primary key.
const suffix = (index: number) => String(index).padStart(16, '0')

export function invokeCommand(ctx: Context) {
  const { did, id } = requireDevice(ctx)
  const { db } = ctx
  const body = JSON.parse(ctx.body)
  check(isObject(body))
  const { target, command, payload, ttl = maxTTL } = body
  check(
    isDevice(target) && typeof command === 'string' && command.length > 0 && command.length <= 255,
  )
  check(isObject(payload) && Number.isSafeInteger(ttl) && ttl >= 0 && ttl <= 10000000)
  const devices = db.get('devices:' + did)
  const recipient = devices?.[target]
  if (!recipient) return deviceError(123)
  const grantKey = deviceGrant(db, did, target)
  const grant = grantKey && db.get(grantKey)
  if (grant?.did !== did || grant.binding !== hash(db.get('link:' + did).secret))
    return deviceError(123)
  if (!Object.hasOwn(recipient.availableCommands ?? {}, command)) return deviceError(157)

  const sender = deviceId(id)
  const data = { command, payload, sender: devices[sender] ? sender : undefined }
  const key = commandPrefix(did, target)
  db.db.exec('BEGIN IMMEDIATE')
  try {
    // Keep the high-water mark beyond message expiry: Firefox saves its cursor.
    const index = (db.get(key) ?? 0) + 1
    db.set(key, index)
    db.set(key + suffix(index), { index, data }, Math.min(ttl, maxTTL))
    if (index > windowSize) db.del(key + suffix(index - windowSize))
    db.db.exec('COMMIT')
  } catch (error) {
    db.db.exec('ROLLBACK')
    throw error
  }
  return { enqueued: true, notified: false }
}

export function pollCommands(ctx: Context) {
  const { did, id } = requireDevice(ctx)
  const current = deviceId(id)
  const { db, url } = ctx
  if (!db.get('devices:' + did)?.[current]) return deviceError(123)
  function parameter(name: string, fallback: number) {
    const values = url.searchParams.getAll(name)
    if (!values.length) return fallback
    check(values.length === 1 && /^\d+$/.test(values[0]) && Number.isSafeInteger(Number(values[0])))
    return Number(values[0])
  }
  const start = parameter('index', 0)
  const limit = parameter('limit', 100)
  check(limit <= 100)
  const key = commandPrefix(did, current)
  // FxAccountsCommands requests lastCommandIndex + 1, so index is inclusive.
  const rows = db.db
    .prepare('SELECT k,v FROM kv WHERE k>=? AND k<? AND expires>? ORDER BY k LIMIT ?')
    .all(key + suffix(start), key + ':', now(), limit + 1)
  const messages = rows
    .slice(0, limit)
    .map(({ k, v }) => JSON.parse(db.vault.open(String(k), String(v))))
  return { index: messages.at(-1)?.index ?? 0, messages, last: !limit || rows.length <= limit }
}

export function notifyDevices(ctx: Context) {
  requireDevice(ctx)
  const body = JSON.parse(ctx.body)
  check(isObject(body))
  const { to, excluded, payload, TTL = 0 } = body
  const ids = (value: unknown) => Array.isArray(value) && value.every(isDevice)
  check(to === 'all' ? excluded === undefined || ids(excluded) : ids(to) && excluded === undefined)
  check(Number.isSafeInteger(TTL) && TTL >= 0)
  check(payload?.command === 'sync:collection_changed' && Number.isSafeInteger(payload.version))
  const { collections, reason } = payload.data ?? {}
  const allowed = [
    'addons',
    'bookmarks',
    'history',
    'forms',
    'prefs',
    'tabs',
    'passwords',
    'clients',
  ]
  check(
    Array.isArray(collections) &&
      collections.length &&
      collections.every((c) => allowed.includes(c)),
  )
  check(new Set(collections).size === collections.length)
  check(reason === undefined || reason === 'sendtab' || reason === 'firstsync')
  // These are best-effort Sync wakeups, not commands. Never fetch client-supplied callbacks.
  return {}
}
