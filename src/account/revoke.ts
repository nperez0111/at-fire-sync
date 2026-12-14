import { grantKey, nativeKey } from '../firefox/grants.ts'
import { hash, sessionKeys } from '../core/crypto.ts'
import { type Store } from '../core/store.ts'
import { profile } from '../firefox/identity.ts'
import { forgetCheck } from '../oauth/checks.ts'

export function clearBrowser(db: Store, browser: string) {
  for (const prefix of [
    'browser:',
    'ios-browser:',
    'settings-notice:',
    'reset-start:',
    'delete-start:',
    'reset-auth:',
    'reset-complete:',
    'unlock:',
    'onboarding:',
  ])
    db.del(prefix + browser)
}

// Grant values can be encrypted, so check ownership through the store.
// Remove the roots as well as their indirect tokens in one local transaction.
export function revokeAccount(db: Store, did: string, outcome: 'pending' | 'reset' | 'delete') {
  db.transaction(() => {
    const grants = new Set<string>()
    const browsers = new Set<string>()
    const mobileSessions = new Set<string>()
    const flows = new Set<string>()
    const receipts: string[] = []
    const indirect: string[] = []
    for (const key of db.liveKeys([
      'browser',
      'login',
      'qr',
      'onboarding',
      'reset-auth',
      'reset-flow',
      'session',
      'ios-refresh',
      'ios-code',
      'access',
      'code',
      'ios-access',
      'ios-session',
      'hawk-grant',
      'pair-transfer',
    ])) {
      const kind = key.split(':', 1)[0]
      if (kind === 'pair-transfer') {
        receipts.push(key)
        continue
      }
      if (['access', 'code', 'ios-access', 'ios-session', 'hawk-grant'].includes(kind)) {
        indirect.push(key)
        continue
      }
      const value = db.get(key)
      if (kind === 'browser' ? value !== did : value?.did !== did) continue
      if (kind === 'browser') browsers.add(key.slice(8))
      if (kind === 'reset-flow') flows.add(key.slice('reset-flow:'.length))
      if (kind === 'ios-code' && value.sessionToken)
        mobileSessions.add(hash(sessionKeys(value.sessionToken).id))
      if (kind === 'session' || kind === 'ios-refresh') {
        grants.add(key)
        db.del('activity:' + key)
      }
      db.del(key)
    }
    for (const key of indirect) {
      const value = db.get(key)
      const grant = key.startsWith('hawk-grant:')
        ? value
        : key.startsWith('ios-session:')
          ? nativeKey(value)
          : grantKey(value?.id, key.startsWith('ios-access:'))
      if (grants.has(grant)) {
        if (key.startsWith('ios-session:')) mobileSessions.add(key.slice('ios-session:'.length))
        db.del(key)
      }
    }
    for (const key of receipts) if (mobileSessions.has(db.get(key))) db.del(key)
    if (flows.size) {
      for (const key of db.liveKeys(['state'])) {
        const state = db.get(key)?.appState
        if (typeof state === 'string' && flows.has(hash(state))) db.del(key)
      }
    }
    for (const browser of browsers) clearBrowser(db, browser)
    for (const prefix of ['devices:', 'sync-status:', 'existing:', 'link:']) db.del(prefix + did)
    db.del('uid:' + profile(did).uid)
    // Match exactly one device segment, even for DIDs containing colons.
    for (const kind of ['commands', 'device-grant']) {
      const prefix = `${kind}:${did}:`
      for (const k of db.keys(prefix, prefix + '~')) {
        const tail = k.slice(prefix.length)
        if (kind === 'commands' ? /^[\w-]{32}:\d*$/.test(tail) : /^[\w-]{32}$/.test(tail)) db.del(k)
      }
    }
    const batches = `batch:${hash(did)}:`
    db.deleteRange(batches, batches + '~')
    if (outcome === 'delete') {
      for (const prefix of ['at:', 'display:', 'display-miss:', 'reset-at:']) db.del(prefix + did)
      // Only a short-lived hashed fence remains for outstanding OAuth requests.
      db.set('deleted-at:' + hash(did), Date.now(), 1200)
    } else db.set('reset-at:' + did, Date.now(), 1200)
    if (outcome === 'pending') db.set('reset-pending:' + did, true)
    else db.del('reset-pending:' + did)
  })
  if (outcome === 'delete') forgetCheck(db, did)
}
