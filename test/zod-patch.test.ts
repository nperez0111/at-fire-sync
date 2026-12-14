import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { expect, test } from 'vitest'

// Scope the temporary audit exception to the one patched SDK dependency.
test('only the backported Zod release is installed', () => {
  const lock = readFileSync('pnpm-lock.yaml', 'utf8')
  const versions = [...lock.matchAll(/^  zod@([^:(]+)(?:\(|:)/gm)].map((match) => match[1])
  expect([...new Set(versions)]).toEqual(['3.25.76'])
})

test('AT SDK rejects oversized arrays before visiting elements in ESM and CommonJS', async () => {
  const sdk = createRequire(import.meta.resolve('@atproto/jwk-jose'))
  const jwk = createRequire(sdk.resolve('@atproto/jwk'))
  const entry = pathToFileURL(jwk.resolve('zod')).href.replace(/\.cjs$/, '.js')
  for (const { z } of [jwk('zod'), await import(/* @vite-ignore */ entry)]) {
    let visited = 0
    const array = z.array(z.string().transform(() => ++visited))
    for (const [schema, size] of [
      [array.max(2), 3],
      [array.length(2), 3],
      [array, 4097],
    ]) {
      const result = await schema.safeParseAsync(Array(size).fill('ok'))
      expect(result.error.issues[0].code).toBe('too_big')
      expect(visited).toBe(0)
    }
    expect(array.parse(['valid'])).toEqual([1])
  }
})
