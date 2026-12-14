import { nativeKey } from '../firefox/grants.ts'
import { render } from '../http/render.ts'
import { syncUsername } from './handle.ts'
import { check } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import { type Context, type RequestContext } from '../http/context.ts'
import { nativeRequest } from '../firefox/native.ts'
import { profile } from '../firefox/identity.ts'
import { nativeCode } from '../firefox/codes.ts'
import { login } from '../ui/site.tsx'
import { screen, setupFirst } from '../ui/pair.tsx'
import { requireGeneration } from '../space/generation.ts'
import { sessionKey } from './session-key.ts'
import { checkPage, pageBinding } from './page-binding.ts'

const qrLifetime = 120
const newKey = () => Buffer.from(random(), 'hex').toString('base64url')

function sessionEnd({ db }: Context, browser: string) {
  const end = db.earliestExpiry('browser:' + browser, 'unlock:' + browser)
  check(end > now(), 410)
  return end
}

async function checkGeneration(context: RequestContext, did: string, generation: string) {
  check(typeof generation === 'string' && !context.db.get('reset-pending:' + did), 409)
  const call = await context.getRemote(context.oauth, did)
  await requireGeneration(call, did, generation)
  check(!context.db.get('reset-pending:' + did), 409)
}

export async function startPairing(context: RequestContext) {
  const { did, browser } = checkPage(context)
  const { db } = context
  const data = pairingData(context)
  const link = db.get('link:' + did)
  check(
    link &&
      link.kid === data.kid &&
      typeof data.proof === 'string' &&
      hash(data.proof) === link.proof,
    409,
  )
  await checkGeneration(context, did, link.generation)
  checkPage(context)
  check(db.get('link:' + did)?.secret === link.secret, 409)
  const id = random().slice(0, 32)
  const key = newKey()
  const wrappingKey = sessionKey(context, !data.cached)
  const end = sessionEnd(context, browser)
  const remaining = Math.min(qrLifetime, end - now())
  db.set(
    'qr:' + id,
    {
      did,
      browser,
      binding: hash(link.secret),
      access: hash(key),
      expires: now() + remaining,
      end,
    },
    remaining,
  )
  return { id, key, remaining, wrappingKey }
}

type Channel = {
  did: string
  browser: string
  binding: string
  expires: number
  end: number
  access?: string
  previous?: { access: string; expires: number }
  usedPrevious?: boolean
  ios?: ReturnType<typeof nativeRequest>
  ticket?: string
  result?: ReturnType<typeof nativeCode> & { receipt: string }
}

function pairingData({ req, origin, body }: Context) {
  check(req.headers.origin === origin, 403)
  return JSON.parse(body)
}

function loadChannel(context: Context) {
  const { db } = context
  const data = pairingData(context)
  check(typeof data.id === 'string' && /^[a-f0-9]{32}$/.test(data.id))
  const name = 'qr:' + data.id
  const channel: Channel = db.get(name)
  check(channel && db.get('browser:' + channel.browser) === channel.did, 410)
  const link = db.get('link:' + channel.did)
  check(link && channel.binding === hash(link.secret), 410)
  const save = () => db.set(name, channel, channel.expires - now())
  return { channel, data, name, save, link }
}

function ownedChannel(context: Context) {
  const state = loadChannel(context)
  const { channel } = state
  check(context.browser === channel.browser && context.did === channel.did && !channel.result, 403)
  return state
}

export async function pairingPage(context: Context) {
  const { db, did } = context
  if (!did) return render(login('/pair'), 'picker')
  if (!db.get('link:' + did)) return render(setupFirst)
  return render(screen(false, await syncUsername(context, did), pageBinding(context)), 'key')
}

export function joinPairing(context: Context) {
  const { db } = context
  const { channel, data, save } = loadChannel(context)
  check(!channel.ios && typeof data.key === 'string', 403)
  const access = hash(data.key)
  // A scan started just before rotation can finish under the old code's
  // original deadline. Both codes claim the same single-use channel.
  channel.usedPrevious = access !== channel.access
  if (channel.usedPrevious)
    check(
      channel.previous && channel.previous.access === access && channel.previous.expires > now(),
      403,
    )
  // Rust begin_pairing_flow omits response_type, unlike email login.
  const params = new URLSearchParams(data.query)
  if (!params.has('response_type')) params.set('response_type', 'code')
  channel.ios = nativeRequest(params)
  const ticket = random()
  channel.ticket = hash(ticket)
  delete channel.access
  delete channel.previous
  channel.expires = Math.min(channel.end, now() + qrLifetime)
  save()
  return {
    ticket,
    name: db.get('display:' + channel.did) || 'AT Fire Sync',
    account: profile(channel.did),
    ios: channel.ios,
  }
}

export function receivePairing(context: Context) {
  const { channel, data, name } = loadChannel(context)
  check(typeof data.ticket === 'string' && channel.ticket === hash(data.ticket), 403)
  if (!channel.result) return {}
  context.db.del(name)
  return channel.result
}

export function pairingStatus(context: Context) {
  const { channel, save } = ownedChannel(context)
  const time = now()
  const remaining = channel.expires - time
  if (channel.ios) return { ios: channel.ios, usedPrevious: channel.usedPrevious, remaining }
  if (remaining > 20 || channel.expires >= channel.end) return { remaining }
  const key = newKey()
  channel.previous = { access: channel.access!, expires: channel.expires }
  channel.access = hash(key)
  channel.expires = Math.min(channel.end, time + qrLifetime)
  save()
  return { key, remaining: channel.expires - time }
}

export async function approvePairing(context: RequestContext) {
  const { db } = context
  const { channel: pending, data, link } = ownedChannel(context)
  check(pending.ios && data.challenge === pending.ios.code_challenge)
  check(typeof data.jwe === 'string' && data.jwe.length > 0 && data.jwe.length < 4096)
  await checkGeneration(context, pending.did, link.generation)
  // Recheck ownership and single use after remote I/O.
  const { channel, save } = ownedChannel(context)
  check(channel.ios && channel.binding === pending.binding, 410)
  const result = nativeCode(db, {
    did: channel.did,
    binding: channel.binding,
    challenge: data.challenge,
    jwe: data.jwe,
    scope: channel.ios.scope,
    clientId: channel.ios.clientId,
  })
  // The phone doesn't have the desktop's browser cookie. Both screens can
  // check this one transfer without retaining the grant or the pairing key.
  const receipt = random()
  db.set('pair-transfer:' + hash(receipt), hash(sessionKeys(result.sessionToken).id), 300)
  channel.result = { ...result, receipt }
  save()
  return { receipt }
}

export function pairingTransfer(context: Context) {
  const { receipt } = pairingData(context)
  check(typeof receipt === 'string', 403)
  const { db } = context
  const session = db.get('pair-transfer:' + hash(receipt))
  check(session, 410)
  const id = db.get('ios-session:' + session)
  const grant = nativeKey(id)
  return { synced: !!(id && db.get(grant) && db.get('activity:' + grant)) }
}
