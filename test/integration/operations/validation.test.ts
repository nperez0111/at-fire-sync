import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'

test('validation rejects overlap across directories and releases the lock after failure', () => {
  const home = mkdtempSync(join(tmpdir(), 'validation-'))
  const guard = resolve('scripts/guard.mjs')
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [guard, ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, USERPROFILE: home },
    })
  try {
    const overlap = run(
      'sh',
      '-ec',
      'cd "$HOME" && exec "$@"',
      'other',
      process.execPath,
      guard,
      process.execPath,
      '-v',
    )
    expect(overlap.status).toBe(75)
    expect(overlap.stderr).toContain('already running')
    expect(overlap.stdout).toBe('')
    expect(run(process.execPath, '-e', 'process.exit(7)').status).toBe(7)
    expect(run(process.execPath, '-v').status).toBe(0)
    const file = 'src/http/security.unit.test.ts'
    const invalid = [
      [],
      ['test/'],
      ['--watch'],
      ['missing.test.ts'],
      [file, file],
      [file, '-t', ''],
    ]
    for (const args of invalid) {
      expect(run('--quick', ...args).status).toBe(2)
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
