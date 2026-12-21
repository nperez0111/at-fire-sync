import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  return result.status ?? 1
}

function quick(file, ...extra) {
  const path = file && relative('.', file)
  if (
    !path ||
    (extra.length && (extra.length !== 2 || extra[0] !== '-t' || !extra[1].trim())) ||
    path.startsWith('-') ||
    path.startsWith('..') ||
    !path.endsWith('.test.ts') ||
    !statSync(path, { throwIfNoEntry: false })?.isFile()
  ) {
    console.error('Usage: pnpm quick <one existing .test.ts file> [-t <test name pattern>]')
    return 2
  }
  const config = path.endsWith('.browser.test.ts') ? ['--config', 'vitest.browser.config.ts'] : []
  const filter = extra.length ? [`--testNamePattern=${extra[1]}`] : []
  return run('vitest', ['run', ...config, '--no-file-parallelism', path, ...filter])
}

function main(command, ...args) {
  if (!command) {
    console.error('Usage: pnpm guard <command> [arguments...]')
    return 2
  }
  // A single OS-backed writer lock across checkouts. No stale PID files after a crash.
  const lock = new DatabaseSync(join(homedir(), '.at-fire-sync-validation.sqlite'))
  try {
    try {
      lock.exec('BEGIN IMMEDIATE')
    } catch (error) {
      if (error.errcode !== 5) throw error // SQLITE_BUSY
      console.error('AT Fire Sync validation already running. Nothing started. Retry later.')
      return 75
    }
    return command === '--quick' ? quick(...args) : run(command, args)
  } finally {
    lock.close()
  }
}

process.exitCode = main(...process.argv.slice(2))
