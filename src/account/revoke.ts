import { hash, sessionKeys } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'
import { profile } from '../firefox/identity.ts'
import { forgetCheck } from '../oauth/checks.ts'

export function clearBrowser(db: Store, browser: string) {
  for (const key of [
    keys.browser,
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
    db.del(key(browser))
}

// Read ownership through the store so encrypted and expired values are handled normally.
function* entries(db: Store, family: typeof keys.session) {
  for (const key of db.keys(family.prefix, family.end)) {
    const value = db.get(key)
    if (value !== undefined) yield { key, value, id: key.slice(family.prefix.length) }
  }
}

function revokeFlows(db: Store, did: string) {
  for (const { id, value } of entries(db, keys.browser)) if (value === did) clearBrowser(db, id)
  for (const family of [keys.login, keys.qr, keys.onboarding, keys.resetAuth]) {
    for (const { key, value } of entries(db, family)) if (value?.did === did) db.del(key)
  }
  const flows = new Set<string>()
  for (const { key, id, value } of entries(db, keys.resetFlow)) {
    if (value?.did !== did) continue
    flows.add(id)
    db.del(key)
  }
  if (flows.size) {
    for (const { key, value } of entries(db, keys.state)) {
      if (typeof value?.appState === 'string' && flows.has(hash(value.appState))) db.del(key)
    }
  }
}

function revokeGrants(db: Store, did: string) {
  const grants = new Set<string>()
  const sessions = new Set<string>()
  for (const family of [keys.session, keys.mobileRefresh]) {
    for (const { key, value } of entries(db, family)) {
      if (value?.did !== did) continue
      grants.add(key)
      db.del(keys.activity(key))
      db.del(key)
    }
  }
  for (const { key, value } of entries(db, keys.mobileCode)) {
    if (value?.did !== did) continue
    sessions.add(hash(sessionKeys(value.sessionToken).id))
    db.del(key)
  }
  for (const { key, id, value } of entries(db, keys.mobileSession)) {
    if (!grants.has(keys.mobileRefresh(value))) continue
    sessions.add(id)
    db.del(key)
  }
  for (const { key, value } of entries(db, keys.pairTransfer)) if (sessions.has(value)) db.del(key)
  for (const { key, value } of entries(db, keys.hawkGrant)) if (grants.has(value)) db.del(key)
  for (const [family, grant] of [
    [keys.access, keys.session],
    [keys.code, keys.session],
    [keys.mobileAccess, keys.mobileRefresh],
  ]) {
    for (const { key, value } of entries(db, family)) if (grants.has(grant(value.id))) db.del(key)
  }
}

// Match exactly one device segment, even for DIDs containing colons.
function removeDevices(db: Store, did: string) {
  for (const [prefix, tail] of [
    [keys.commands(did), /^[\w-]{32}:\d*$/],
    [keys.deviceGrant(did, ''), /^[\w-]{32}$/],
  ] as const) {
    for (const key of db.keys(prefix, prefix + '~'))
      if (tail.test(key.slice(prefix.length))) db.del(key)
  }
}

export function revokeAccount(db: Store, did: string, outcome: 'pending' | 'reset' | 'delete') {
  db.transaction(() => {
    revokeFlows(db, did)
    revokeGrants(db, did)
    removeDevices(db, did)
    for (const key of [keys.devices, keys.syncStatus, keys.existing, keys.link]) db.del(key(did))
    db.del(keys.uid(profile(did).uid))
    const batches = keys.batch(hash(did), '')
    db.deleteRange(batches, batches + '~')
    if (outcome === 'delete') {
      for (const key of [keys.at, keys.display, keys.displayMiss, keys.resetAt]) db.del(key(did))
      // Only a short-lived hashed fence remains for outstanding OAuth requests.
      db.set(keys.deletedAt(hash(did)), Date.now(), 1200)
    } else db.set(keys.resetAt(did), Date.now(), 1200)
    if (outcome === 'pending') db.set(keys.resetPending(did), true)
    else db.del(keys.resetPending(did))
  })
  if (outcome === 'delete') forgetCheck(db, did)
}
