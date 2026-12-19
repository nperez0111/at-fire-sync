import { execFileSync } from 'node:child_process'
import { expect, test } from 'vitest'

test('reloading the server logger keeps a single active sink', () => {
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      await import('./src/core/log.ts')
      const { log } = await import('./src/core/log.ts?reload')
      log({ event: 'diagnostics_failed' })
      `,
    ],
    { encoding: 'utf8', env: { NODE_ENV: 'development' } },
  )
  expect(JSON.parse(output)).toMatchObject({ event: 'diagnostics_failed' })
})

test('production logs expose SQL timings without leaking keys or values', () => {
  const output = execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
      import { Store } from './src/core/store.ts'
      import { maintain } from './src/core/maintenance.ts'
      const store = new Store(':memory:')
      await store.set('private-key', 'private-value')
      await maintain(store, ':memory:')
      store.db.exec('DROP TABLE kv')
      await maintain(store, ':memory:')
      `,
    ],
    { encoding: 'utf8', env: { NODE_ENV: 'production' } },
  )
  expect(output).not.toContain('private')
  const [sample, failure] = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(sample).toMatchObject({
    service: 'at-fire-sync',
    event: 'sqlite',
    level: 'info',
    operations: 2,
    max_ms: expect.any(Number),
    timestamp: expect.any(String),
  })
  expect(failure).toMatchObject({
    service: 'at-fire-sync',
    event: 'sqlite_maintenance_failed',
    level: 'error',
  })
}, 15000)
