import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'

export function removeCommands(db: Store, did: string, id: string) {
  const key = keys.commands(did, id)
  db.deleteRange(key, key + ':')
}
