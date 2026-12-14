import type { Store } from '../core/store.ts'

export function commandPrefix(did: string, id: string) {
  return `commands:${did}:${id}:`
}

export function removeCommands(db: Store, did: string, id: string) {
  const key = commandPrefix(did, id)
  db.deleteRange(key, key + ':')
}
