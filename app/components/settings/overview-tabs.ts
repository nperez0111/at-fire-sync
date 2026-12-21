import { readTabs } from '../../../src/client/device-tabs.ts'
import { label } from '../../../src/client/device-identity.ts'

type Row = { id: string; value: unknown; error?: string }
type Page = { records: Row[]; next?: string }
type Group = {
  name: string
  tabs: { title: string; href: string; site: string }[]
}

export const batch = 6

// Project one tabs page. Discard back history, icons and raw device records.
export function tabPreview({ records, next }: Page) {
  const groups: Group[] = []
  let unreadable = false
  let hidden = false
  for (const { id, value, error } of records) {
    const session = error ? undefined : readTabs(id, value)
    if (session === null) continue
    if (!session) {
      unreadable = true
      continue
    }
    hidden ||= session.hidden > 0
    if (!session.tabs.length) continue
    const name =
      value && typeof value === 'object' && 'clientName' in value ? label(value.clientName) : ''
    const tabs = session.tabs
      .sort((a, b) => b.lastUsed - a.lastUsed)
      .map(({ title, href, site }) => ({
        title: title.replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, ' ').trim() || site,
        href,
        site,
      }))
    groups.push({ name: name || 'Unnamed device', tabs })
  }
  return { groups, next, unreadable, hidden }
}

export function matchingTabs(groups: Group[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  if (!terms[0]) return groups
  return groups.flatMap(({ name, tabs }) => {
    const matches = tabs.filter(({ title, site }) => {
      const text = `${title} ${site}`.toLowerCase()
      return terms.every((term) => text.includes(term))
    })
    return matches.length ? [{ name, tabs: matches }] : []
  })
}

export function tabCount(
  page: Pick<ReturnType<typeof tabPreview>, 'groups' | 'next'> & { number: number },
) {
  const total = page.groups.reduce((sum, group) => sum + group.tabs.length, 0)
  const devices = page.groups.length > 1 ? ` · ${page.groups.length} devices` : ''
  const scope = page.number > 1 || page.next ? ' on this page' : ''
  return `${total.toLocaleString()} ${total === 1 ? 'tab' : 'tabs'}${devices}${scope}`
}

export function visibleDevices(groups: Group[], count = batch, limits: number[] = []) {
  return groups.slice(0, count).map(({ name, tabs }, index) => ({
    name,
    total: tabs.length,
    tabs: tabs.slice(0, limits[index] ?? batch),
  }))
}

// Keep cursors, not previous decrypted pages. Commit navigation only after
// a successful read so a failed request can be retried from the same page.
export function tabPages(read: (cursor?: string) => Promise<Page>, signal: AbortSignal) {
  const cursors: (string | undefined)[] = [undefined]
  let next: string | undefined
  return async (direction: 'first' | 'previous' | 'next') => {
    signal.throwIfAborted()
    if ((direction === 'next' && !next) || (direction === 'previous' && cursors.length < 2))
      throw new RangeError('No page in that direction')
    const cursor = direction === 'first' ? undefined : direction === 'next' ? next : cursors.at(-2)
    const page = await read(cursor)
    signal.throwIfAborted()
    const result = tabPreview(page)
    if (direction === 'next') cursors.push(cursor)
    else if (direction === 'previous') cursors.pop()
    else cursors.length = 1
    next = result.next
    return { ...result, number: cursors.length }
  }
}
