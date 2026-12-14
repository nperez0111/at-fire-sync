import { grantKey, nativeKey } from '../firefox/grants.ts'
import { hash } from '../core/crypto.ts'
import { type Store } from '../core/store.ts'
import { profile } from '../firefox/identity.ts'

// Grant values can be encrypted, so check ownership through the store.
// Remove the roots as well as their indirect tokens in one local transaction.
export function revokeAccount(db: Store, did: string, pending: boolean) {
  db.transaction(() => {
    const grants = new Set<string>()
    const browsers = new Set<string>()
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
    ])) {
      const kind = key.split(':', 1)[0]
      if (['access', 'code', 'ios-access', 'ios-session', 'hawk-grant'].includes(kind)) {
        indirect.push(key)
        continue
      }
      const value = db.get(key)
      if (kind === 'browser' ? value !== did : value?.did !== did) continue
      if (kind === 'browser') browsers.add(key.slice(8))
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
      if (grants.has(grant)) db.del(key)
    }
    for (const browser of browsers)
      for (const prefix of ['ios-browser:', 'settings-notice:', 'reset-start:', 'unlock:'])
        db.del(prefix + browser)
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
    db.set('reset-at:' + did, Date.now(), 1200)
    if (pending) db.set('reset-pending:' + did, true)
    else db.del('reset-pending:' + did)
  })
}
