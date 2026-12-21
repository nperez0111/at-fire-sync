import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

// Run after the successful smoke test on the same bundle. Either reject the
// configuration at startup or refuse to serve setup instructions.
const env = {
  HOST: '127.0.0.1',
  PORT: process.env.PORT || '8000',
  NODE_ENV: 'production',
  DB: ':memory:',
  ORIGIN: '',
}
const server = spawn(process.execPath, ['.output/server/index.mjs'], {
  env,
  stdio: ['ignore', 'ignore', 'pipe'],
})
let diagnostic = ''
server.stderr.setEncoding('utf8').on('data', (chunk) => {
  diagnostic += chunk
})
const closed = once(server, 'close')
const signal = AbortSignal.timeout(15000)
try {
  for (;;) {
    if (server.exitCode !== null || server.signalCode !== null) {
      assert.ok(server.exitCode > 0, 'Unexpected server termination')
      break
    }
    try {
      const res = await fetch(`http://${env.HOST}:${env.PORT}/setup`, {
        signal,
        redirect: 'manual',
        headers: { accept: 'text/html', 'x-forwarded-host': 'untrusted.invalid' },
      })
      assert.ok(res.status >= 500, `Setup returned ${res.status} without ORIGIN`)
      break
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error
      await delay(100)
    }
  }
} finally {
  server.kill()
  await closed
}
assert.ok(diagnostic.includes('Set ORIGIN to the public HTTPS origin'), 'Missing ORIGIN diagnostic')
console.log('Setup refused to run without ORIGIN.')
