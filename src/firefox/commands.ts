import * as v from 'valibot'
import { deviceGrant, withGrant } from './registry.ts'
import { check, json, jsonObject, parse } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { requireDevice } from './auth.ts'
import { keys } from '../core/keys.ts'
import { deviceId, grantKey, linked } from './grants.ts'
import { deviceIdSchema as device } from './identity.ts'

// FxA pushbox caps TTLs at 28 days. Keep a bounded replay window as well:
// polls aren't acknowledgments, so successful delivery doesn't remove a message.
const maxTTL = 28 * 86400
const windowSize = 256
const unsigned = v.pipe(v.number(), v.safeInteger(), v.minValue(0))
const cursor = v.strictTuple([v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number), unsigned)])
const invocation = v.pipe(
  json,
  v.object({
    target: device,
    command: v.pipe(v.string(), v.nonEmpty(), v.maxLength(255)),
    payload: jsonObject,
    ttl: v.optional(v.pipe(unsigned, v.maxValue(10000000)), maxTTL),
  }),
)
const engine = v.picklist([
  'addons',
  'bookmarks',
  'history',
  'forms',
  'prefs',
  'tabs',
  'passwords',
  'clients',
])
const notification = v.pipe(
  json,
  v.object({
    to: v.union([v.literal('all'), v.array(device)]),
    excluded: v.optional(v.array(device)),
    TTL: v.optional(unsigned),
    payload: v.object({
      command: v.literal('sync:collection_changed'),
      version: v.pipe(v.number(), v.safeInteger()),
      data: v.object({
        collections: v.pipe(
          v.array(engine),
          v.nonEmpty(),
          v.check((names) => new Set(names).size === names.length),
        ),
        reason: v.optional(v.picklist(['sendtab', 'firstsync'])),
      }),
    }),
  }),
  v.check(({ to, excluded }) => to === 'all' || excluded === undefined),
)

function deviceError(errno: 123 | 157) {
  const message = errno === 123 ? 'Unknown device' : 'Unavailable device command.'
  return Response.json({ code: 400, errno, error: 'Bad Request', message }, { status: 400 })
}

// Fixed-width decimal suffixes allow paging by index using the kv primary key.
const suffix = (index: number) => String(index).padStart(16, '0')

export async function invokeCommand(ctx: Context) {
  const { did, id, grant: mobile } = await requireDevice(ctx)
  const { db } = ctx
  const { target, command, payload, ttl } = parse(invocation, ctx.body)
  return withGrant(
    db,
    grantKey(id, !!mobile),
    async () => {
      const devices = await db.get(keys.devices(did))
      const recipient = devices?.[target]
      if (!recipient) return deviceError(123)
      const root = await deviceGrant(db, did, target)
      const grant = root && (await db.get(root))
      if (grant?.did !== did || !(await linked(db, grant))) return deviceError(123)
      if (!Object.hasOwn(recipient.availableCommands ?? {}, command)) return deviceError(157)

      const sender = deviceId(id)
      const data = { command, payload, sender: devices[sender] ? sender : undefined }
      const key = keys.commands(did, target)
      // Keep the high-water mark beyond message expiry: Firefox saves its cursor.
      const index = ((await db.get(key)) ?? 0) + 1
      await db.set(key, index)
      await db.set(key + suffix(index), { index, data }, Math.min(ttl, maxTTL))
      if (index > windowSize) await db.del(key + suffix(index - windowSize))
      return { enqueued: true, notified: false }
    },
    did,
  )
}

export async function pollCommands(ctx: Context) {
  const { did, id } = await requireDevice(ctx)
  const current = deviceId(id)
  const { db, url } = ctx
  if (!(await db.get(keys.devices(did)))?.[current]) return deviceError(123)
  function parameter(name: string, fallback: number) {
    const values = url.searchParams.getAll(name)
    if (!values.length) return fallback
    return parse(cursor, values)[0]
  }
  const start = parameter('index', 0)
  const limit = parameter('limit', 100)
  check(limit <= 100)
  const key = keys.commands(did, current)
  // FxAccountsCommands requests lastCommandIndex + 1, so index is inclusive.
  const { values: messages, last } = await db.page(key + suffix(start), key + ':', limit)
  return { index: messages.at(-1)?.index ?? 0, messages, last }
}

export async function notifyDevices(ctx: Context) {
  await requireDevice(ctx)
  parse(notification, ctx.body)
  // These are best-effort Sync wakeups, not commands. Never fetch client-supplied callbacks.
  return {}
}
