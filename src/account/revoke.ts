import { hash, sessionKeys } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'
import { profile } from '../firefox/identity.ts'
import { forgetCheck } from '../oauth/checks.ts'

export async function clearBrowser(db: Store, browser: string) {
  for (const key of [
    keys.browser,
    keys.continuity,
    keys.mobileBrowser,
    keys.settingsNotice,
    keys.resetStart,
    keys.deleteStart,
    keys.resetAuth,
    keys.resetComplete,
    keys.unlock,
    keys.setupDraft,
    keys.onboarding,
  ])
    await db.del(key(browser))
}

type Stored = Awaited<ReturnType<Store['get']>>

// Each reset already holds its own rows. Locking unrelated accounts while
// scanning can deadlock two resets. Recheck ownership after taking the lock.
async function* entries(
  db: Store,
  family: typeof keys.session,
  matches: (value: Stored) => boolean,
) {
  for await (const { key, value: candidate } of db.scan(family.prefix, family.end)) {
    if (!matches(candidate)) continue
    const value = await db.get(key)
    if (value !== undefined && matches(value))
      yield { key, value, id: key.slice(family.prefix.length) }
  }
}

export async function revokeBrowsers(db: Store, did: string) {
  for await (const { id } of entries(db, keys.browser, (owner) => owner === did))
    await clearBrowser(db, id)
}

async function revokeFlows(db: Store, did: string) {
  await revokeBrowsers(db, did)
  const owned = (value: Stored) => value?.did === did
  for (const family of [keys.login, keys.qr, keys.onboarding, keys.resetAuth]) {
    for await (const { key } of entries(db, family, owned)) await db.del(key)
  }
  const flows = new Set<string>()
  for await (const { key, id } of entries(db, keys.resetFlow, owned)) {
    flows.add(id)
    await db.del(key)
  }
  if (flows.size) {
    const reset = (value: Stored) =>
      typeof value?.appState === 'string' && flows.has(hash(value.appState))
    for await (const { key } of entries(db, keys.state, reset)) await db.del(key)
  }
}

async function revokeGrants(db: Store, did: string) {
  const grants = new Set<string>()
  const sessions = new Set<string>()
  const owned = (value: Stored) => value?.did === did
  for (const family of [keys.session, keys.mobileRefresh]) {
    for await (const { key } of entries(db, family, owned)) {
      grants.add(key)
      await db.del(keys.activity(key))
      await db.del(key)
    }
  }
  for await (const { key, value } of entries(db, keys.mobileCode, owned)) {
    sessions.add(hash(sessionKeys(value.sessionToken).id))
    await db.del(key)
  }
  const mobile = (id: string) => grants.has(keys.mobileRefresh(id))
  for await (const { key, id } of entries(db, keys.mobileSession, mobile)) {
    sessions.add(id)
    await db.del(key)
  }
  for await (const { key } of entries(db, keys.pairTransfer, (id) => sessions.has(id)))
    await db.del(key)
  for await (const { key } of entries(db, keys.hawkGrant, (root) => grants.has(root)))
    await db.del(key)
  for (const [family, grant] of [
    [keys.access, keys.session],
    [keys.code, keys.session],
    [keys.mobileAccess, keys.mobileRefresh],
  ]) {
    for await (const { key } of entries(db, family, (value) => grants.has(grant(value.id))))
      await db.del(key)
  }
}

// Match exactly one device segment, even for DIDs containing colons.
async function removeDevices(db: Store, did: string) {
  for (const [prefix, tail] of [
    [keys.commands(did), /^[\w-]{32}:\d*$/],
    [keys.deviceGrant(did, ''), /^[\w-]{32}$/],
  ] as const) {
    for (const key of await db.keys(prefix, prefix + '~'))
      if (tail.test(key.slice(prefix.length))) await db.del(key)
  }
}

// Called inside the same account transaction as the ownership check and session rotation.
export async function revokeAccount(
  db: Store,
  did: string,
  outcome: 'pending' | 'reset' | 'delete',
) {
  await revokeFlows(db, did)
  await revokeGrants(db, did)
  await removeDevices(db, did)
  // A reset removes the link before remote erasure can finish. Remember only
  // accounts that completed setup, including while a reset is pending.
  if (outcome === 'delete') await db.del(keys.member(did))
  else if (await db.get(keys.link(did))) await db.set(keys.member(did), true, 'permanent')
  for (const key of [keys.devices, keys.syncStatus, keys.existing, keys.link])
    await db.del(key(did))
  await db.del(keys.uid(profile(did).uid))
  const batches = keys.batch(hash(did), '')
  await db.deleteRange(batches, batches + '~')
  if (outcome === 'delete') {
    for (const key of [keys.at, keys.display, keys.displayMiss, keys.avatar, keys.resetAt])
      await db.del(key(did))
    // Only a short-lived hashed fence remains for outstanding OAuth requests.
    await db.set(keys.deletedAt(hash(did)), Date.now(), 1200)
  } else await db.set(keys.resetAt(did), Date.now(), 1200)
  if (outcome === 'pending') await db.set(keys.resetPending(did), true)
  else await db.del(keys.resetPending(did))
  if (outcome === 'delete') forgetCheck(db, did)
}
