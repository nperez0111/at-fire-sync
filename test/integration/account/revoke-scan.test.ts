import { expect, test } from 'vitest'
import { revokeBrowsers } from '../../../src/account/revoke.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'

test('revocation pages past unrelated sessions without a query per browser', async () => {
  const db = new Store(':memory:')
  try {
    for (let i = 0; i < 300; i++)
      await db.set(keys.browser(String(i).padStart(3, '0')), i % 127 === 0 ? 'target' : 'other')
    db.takeMetrics()
    await db.transaction(() => revokeBrowsers(db, 'target'))
    expect(db.takeMetrics().operations).toBeLessThan(60)
    const left = await db.keys(keys.browser.prefix, keys.browser.end)
    expect(left).toHaveLength(297)
    for (const id of ['000', '127', '254']) expect(left).not.toContain(keys.browser(id))
  } finally {
    await db.close()
  }
})
