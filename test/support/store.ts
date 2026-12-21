import { onTestFinished } from 'vitest'
import { Store } from '../../src/core/store.ts'

export function testStore() {
  const db = new Store(':memory:')
  onTestFinished(() => db.close())
  return db
}
