import { accountTransaction } from './transaction.ts'
import { keys } from '../core/keys.ts'
import * as v from 'valibot'
import { renderPage } from '../http/render.ts'
import { syncUsername } from './handle.ts'
import { check, parse } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import { type Context, type RequestContext } from '../http/context.ts'
import { nativeRequest } from '../firefox/native.ts'
import { base64url32, keyId, profile } from '../firefox/identity.ts'
import { checkLink } from '../firefox/link.ts'
import { nativeCode } from '../firefox/codes.ts'
import { login } from '../ui/site.tsx'
import { screen, setupFirst } from '../ui/pair.tsx'
import { requireGeneration } from '../space/generation.ts'
import { sessionKey } from './session-key.ts'
import { checkPage, pageBinding } from './page-binding.ts'

const qrLifetime = 120
const channelId = v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/))
const encryptedKeys = v.pipe(v.string(), v.nonEmpty(), v.maxLength(4095))
const newKey = () => Buffer.from(random(), 'hex').toString('base64url')

async function sessionEnd({ db }: Context, browser: string) {
  const end = await db.earliestExpiry(keys.browser(browser), keys.unlock(browser))
  check(end > now(), 410)
  return end
}

async function checkGeneration(context: RequestContext, did: string, generation: string) {
  check(typeof generation === 'string' && !(await context.db.get(keys.resetPending(did))), 409)
  const call = await context.getRemote(context.oauth, did)
  await requireGeneration(call, did, generation)
  check(!(await context.db.get(keys.resetPending(did))), 409)
}

export async function startPairing(context: RequestContext) {
  const { did, browser } = await checkPage(context)
  const { db } = context
  const data = pairingData(context)
  check(!(await db.get(keys.resetPending(did))), 409)
  check(v.is(keyId, data?.kid) && v.is(base64url32, data?.proof), 409)
  const link = await checkLink(db, did, context.origin, data.kid, data.proof)
  check(link, 409)
  await checkGeneration(context, did, link.generation)
  return accountTransaction(db, did, async () => {
    await checkPage(context)
    check((await db.get(keys.link(did)))?.secret === link.secret, 409)
    const id = random().slice(0, 32)
    const key = newKey()
    const wrappingKey = await sessionKey(context, !data.cached)
    const end = await sessionEnd(context, browser)
    const remaining = Math.min(qrLifetime, end - now())
    await db.set(
      keys.qr(id),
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
  })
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
  mobile?: ReturnType<typeof nativeRequest>
  ticket?: string
  result?: Awaited<ReturnType<typeof nativeCode>> & { receipt: string }
}

function pairingData({ req, origin, body }: Context) {
  check(req.headers.origin === origin, 403)
  return JSON.parse(body)
}

// A phone has no browser session. Read only the lock owner first; always
// reload the live channel and verify its binding inside the transaction.
async function channelTransaction<T>(context: Context, run: () => Promise<T>) {
  const id = parse(channelId, pairingData(context)?.id)
  const channel: Channel = await context.db.get(keys.qr(id))
  check(channel, 410)
  return accountTransaction(context.db, channel.did, run)
}

async function loadChannel(context: Context) {
  const { db } = context
  const data = pairingData(context)
  const name = keys.qr(parse(channelId, data?.id))
  const channel: Channel = await db.get(name)
  check(channel && (await db.get(keys.browser(channel.browser))) === channel.did, 410)
  const link = await db.get(keys.link(channel.did))
  check(link && channel.binding === hash(link.secret), 410)
  const save = () => db.set(name, channel, channel.expires - now())
  return { channel, data, name, save, link }
}

async function ownedChannel(context: Context) {
  const state = await loadChannel(context)
  const { channel } = state
  check(context.browser === channel.browser && context.did === channel.did && !channel.result, 403)
  return state
}

export async function pairingPage(context: Context) {
  const { db, did } = context
  if (!did) return renderPage(context, '/pair', login('/pair'), 'picker')
  if (!(await db.get(keys.link(did)))) return renderPage(context, '/pair', setupFirst)
  return renderPage(
    context,
    '/pair',
    screen(false, await syncUsername(context, did), pageBinding(context)),
    'key',
  )
}

export async function joinPairing(context: Context) {
  const { db } = context
  return channelTransaction(context, async () => {
    const { channel, data, save } = await loadChannel(context)
    check(!channel.mobile && typeof data.key === 'string', 403)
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
    channel.mobile = nativeRequest(params)
    const ticket = random()
    channel.ticket = hash(ticket)
    delete channel.access
    delete channel.previous
    channel.expires = Math.min(channel.end, now() + qrLifetime)
    await save()
    return {
      ticket,
      name: (await db.get(keys.display(channel.did))) || 'AT Fire Sync',
      account: profile(channel.did),
      mobile: channel.mobile,
    }
  })
}

export async function receivePairing(context: Context) {
  return channelTransaction(context, async () => {
    const { channel, data, name } = await loadChannel(context)
    check(typeof data.ticket === 'string' && channel.ticket === hash(data.ticket), 403)
    if (!channel.result) return {}
    await context.db.del(name)
    return channel.result
  })
}

export async function pairingStatus(context: Context) {
  return channelTransaction(context, async () => {
    const { channel, save } = await ownedChannel(context)
    const time = now()
    const remaining = channel.expires - time
    if (channel.mobile)
      return { mobile: channel.mobile, usedPrevious: channel.usedPrevious, remaining }
    if (remaining > 20 || channel.expires >= channel.end) return { remaining }
    const key = newKey()
    channel.previous = { access: channel.access!, expires: channel.expires }
    channel.access = hash(key)
    channel.expires = Math.min(channel.end, time + qrLifetime)
    await save()
    return { key, remaining: channel.expires - time }
  })
}

export async function approvePairing(context: RequestContext) {
  const { db } = context
  const { channel: pending, data, link } = await ownedChannel(context)
  check(pending.mobile && data.challenge === pending.mobile.code_challenge)
  const jwe = parse(encryptedKeys, data.jwe)
  await checkGeneration(context, pending.did, link.generation)
  // Recheck ownership and single use after remote I/O.
  return accountTransaction(db, pending.did, async () => {
    const { channel, save } = await ownedChannel(context)
    check(channel.mobile && channel.binding === pending.binding, 410)
    const result = await nativeCode(db, {
      did: channel.did,
      binding: channel.binding,
      challenge: data.challenge,
      jwe,
      scope: channel.mobile.scope,
      clientId: channel.mobile.clientId,
    })
    // The phone doesn't have the desktop's browser cookie. Both screens can
    // check this one transfer without retaining the grant or the pairing key.
    const receipt = random()
    await db.set(keys.pairTransfer(hash(receipt)), hash(sessionKeys(result.sessionToken).id), 300)
    channel.result = { ...result, receipt }
    await save()
    return { receipt }
  })
}

export async function pairingTransfer(context: Context) {
  const { receipt } = pairingData(context)
  check(typeof receipt === 'string', 403)
  const { db } = context
  const session = await db.get(keys.pairTransfer(hash(receipt)))
  check(session, 410)
  const id = await db.get(keys.mobileSession(session))
  const grant = keys.mobileRefresh(id)
  return { synced: !!(id && (await db.get(grant)) && (await db.get(keys.activity(grant)))) }
}
