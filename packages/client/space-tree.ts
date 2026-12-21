// Height 1 contains pairs. Higher levels store inclusive child bounds and totals.
export type Link<K> = [min: K, max: K, ref: string, count: number, bytes: number]
export type Row<K, V> = [K, V] | Link<K>
export type Range<K> = { gt?: K; gte?: K; lt?: K; lte?: K; reverse?: boolean }

export function last<K, V>(row: Row<K, V>) {
  return row.length === 2 ? row[0] : row[1]
}

// Only descend into intersecting children. Readers own decoding, validation
// and caching; a point lookup can stop after its first matching leaf.
export async function* scanTree<K, V>(
  height: number,
  read: (height: number, parent?: Link<K>) => Promise<Row<K, V>[]>,
  compare: (a: K, b: K) => number,
  range: Range<K>,
  parent?: Link<K>,
): AsyncGenerator<[K, V]> {
  const rows = await read(height, parent)
  const { gt, gte, lt, lte, reverse } = range
  for (let i = 0; i < rows.length; i++) {
    const row = rows[reverse ? rows.length - 1 - i : i]
    if (
      (gt !== undefined && compare(last(row), gt) <= 0) ||
      (gte !== undefined && compare(last(row), gte) < 0) ||
      (lt !== undefined && compare(row[0], lt) >= 0) ||
      (lte !== undefined && compare(row[0], lte) > 0)
    )
      continue
    if (row.length === 2) yield row
    else yield* scanTree(height - 1, read, compare, range, row)
  }
}
