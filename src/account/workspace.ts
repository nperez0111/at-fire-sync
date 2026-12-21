import type { WorkspaceProfile } from '../../shared/workspace.ts'
import { random } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { secureFetch } from '../core/transport.ts'
import { check } from '../core/validation.ts'
import type { Context } from '../http/context.ts'
import { lookupHandle } from './handle.ts'
import { pageBinding } from './page-binding.ts'
import { perAccount } from './pending.ts'
import { accountTransaction } from './transaction.ts'

type Avatar = { version: string; jpeg: string }
const pending = perAccount<Avatar | null>()

async function read(url: string, type: string, limit: number, signal: AbortSignal) {
  const response = await secureFetch(url, {
    signal,
    credentials: 'omit',
    headers: { accept: type },
  })
  const reader = response.body?.getReader()
  if (!reader) return
  try {
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== type)
      return
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.length
      if (size > limit) return
      chunks.push(value)
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
}

async function thumbnail(did: string): Promise<Avatar | null> {
  const signal = AbortSignal.timeout(3500)
  const url = new URL('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile')
  url.searchParams.set('actor', did)
  const json = await read(url.href, 'application/json', 64 * 1024, signal)
  if (!json) return null
  const actor = JSON.parse(json.toString())
  if (actor?.did !== did || typeof actor.avatar !== 'string') return null
  // Never fetch a profile-supplied URL. Only reuse the raw blob CID from
  // the exact CDN path for this account, and request a resized JPEG.
  const match =
    /^https:\/\/cdn\.bsky\.app\/img\/avatar\/plain\/(did:(?:plc|web):[a-zA-Z0-9.:-]+)\/(bafkrei[a-z2-7]{52})(?:@jpeg|@webp)?$/.exec(
      actor.avatar,
    )
  if (!match || match[1] !== did) return null
  const image = await read(
    `https://cdn.bsky.app/img/avatar_thumbnail/plain/${did}/${match[2]}@jpeg`,
    'image/jpeg',
    256 * 1024,
    signal,
  )
  if (
    !image ||
    image.length < 5 ||
    image.readUIntBE(0, 3) !== 0xffd8ff ||
    image.readUInt16BE(image.length - 2) !== 0xffd9
  )
    return null
  return { version: random(), jpeg: image.toString('base64') }
}

function avatarFor({ db, browser }: Context, did: string) {
  return pending(db, did, async () => {
    const key = keys.avatar(did)
    const cached = await db.get(key)
    if (cached !== undefined) return cached
    const avatar = await thumbnail(did).catch(() => null)
    // A logout or deletion during the network requests must not recreate state.
    return accountTransaction(db, did, async () => {
      if (!browser || (await db.get(keys.browser(browser))) !== did) return null
      // Another replica may have finished while we fetched. Keep the first
      // successful URL stable, but allow a success to replace a cached miss.
      const current: Avatar | null | undefined = await db.get(key)
      if (current || (current === null && !avatar)) return current
      await db.set(key, avatar, avatar ? 900 : 60)
      return avatar
    })
  })
}

export async function workspaceProfile(ctx: Context): Promise<WorkspaceProfile> {
  const { db, did, browser, req } = ctx
  check(did && browser && req.headers['x-account-binding'] === pageBinding(ctx), 403)
  // Settings-only OAuth skips connection preflight. Resolve even on a cold
  // display cache, separately from login, SSR and the optional public image.
  const [name, avatar] = await Promise.all([
    lookupHandle(ctx, did),
    avatarFor(ctx, did).catch(() => null),
  ])
  check((await db.get(keys.browser(browser))) === did, 403)
  return {
    name: name.startsWith('@') ? name : undefined,
    avatar: avatar ? `/api/workspace/avatar?v=${avatar.version}` : undefined,
  }
}

export async function workspaceAvatar({ db, did, browser, url }: Context) {
  check(did && browser, 403)
  // The public cache version prevents a stale tab displaying a new account's
  // image. Only the live session cookie selects and authorizes the account.
  const avatar: Avatar | null = await db.get(keys.avatar(did))
  check(avatar && url.searchParams.get('v') === avatar.version, 404)
  check((await db.get(keys.browser(browser))) === did, 403)
  return new Response(Buffer.from(avatar.jpeg, 'base64'), {
    headers: {
      'content-type': 'image/jpeg',
      'cross-origin-resource-policy': 'same-origin',
      'content-security-policy': "default-src 'none'; sandbox; frame-ancestors 'none'",
    },
  })
}
