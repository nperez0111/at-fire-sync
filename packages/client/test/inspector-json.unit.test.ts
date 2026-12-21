import assert from 'node:assert/strict'
import { test } from 'vitest'
import { parseInspectorJson as parse } from '../inspector-json.ts'

test('duplicate keys are checked after unescaping and scoped to one object', () => {
  for (const text of [
    '{"a":1,"a":2}',
    '[{"a":[],"\\u0061":{}}]',
    '{"nested":{"__proto__":null,"__proto__":true}}',
    '{"":1,"":2}',
  ])
    assert.throws(() => parse(text), /Duplicate/)
  const text = String.raw`{"a":[{"a":"a"},{"a":"\"\\[],1e999"}],"__proto__":false}`
  assert.deepEqual(parse(text), JSON.parse(text))
  assert.throws(() => parse('{"private": broken}'), { message: 'Invalid JSON.' })
})

test('numbers must survive formatting without rounding, overflow or underflow', () => {
  for (const token of [
    '9007199254740992',
    '-9007199254740993',
    '1e20',
    '-1e309',
    '1e-9999',
    '-0',
    '-0.00e3',
    '1.0000000000000001',
    '0.10000000000000001',
    '4.9e-324',
  ])
    assert.throws(() => parse(`{"n":[${token}]}`), /safely/)
  const text = '[0,0e99999,0.10,-1.20E+2,1.234e-05,5e-324,9007199254740991]'
  assert.deepEqual(parse(text), JSON.parse(text))
})

test('bound nesting and two-space indentation even for small compact records', () => {
  const nested = (depth: number, inner: string) => '['.repeat(depth) + inner + ']'.repeat(depth)
  assert.throws(() => parse(nested(65, '0')), /deeply/)
  assert.throws(() => parse(nested(64, '0,'.repeat(9000) + '0')), /Formatted/)
  const edge = '["' + 'x'.repeat(1024 * 1024 - 8) + '"]'
  assert.equal(JSON.stringify(parse(edge), null, 2).length, 1024 * 1024)
  assert.throws(() => parse(edge.replace('x', 'xx')), /Formatted/)
  assert.throws(() => parse(' '.repeat(1024 * 1024) + '0'), /large/)
})
