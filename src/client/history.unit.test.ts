import { expect, test } from 'vitest'
import { filterVisits, mergeVisits } from './history.ts'

function visits(...times: number[]) {
  return times.map((micros, i) => ({
    key: String(i),
    micros,
    page: { title: '', url: '', site: '', search: '' },
  }))
}

test('merging history pages preserves stable visit order across page boundaries', () => {
  const current = visits(9, 7, 7, 2)
  for (const batch of [visits(), visits(1, 2), visits(3, 10, 7, 7, 1), visits(12, 14)]) {
    const expected = current.concat(batch).sort((a, b) => b.micros - a.micros)
    const merged = mergeVisits(current, batch)
    batch.length = 0
    expect(merged).toHaveLength(expected.length)
    expected.forEach((visit, index) => expect(merged[index]).toBe(visit))
  }
})

test('unfiltered history reuses the loaded timeline', () => {
  const current = visits(9, 7, 2)
  expect(filterVisits(current, '  ', '', '')).toBe(current)
})
