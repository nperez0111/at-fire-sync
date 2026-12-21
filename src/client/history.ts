import { history } from '../../packages/client/views.ts'

type Visit = {
  key: string
  micros: number
  page: { title: string; url: string; site: string; search: string }
}

export function localDay(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function readVisits(records: readonly { id: string; value: unknown }[]) {
  const visits: Visit[] = []
  let skipped = 0
  for (const { id, value } of records) {
    try {
      const entry = history(value)
      if (entry.kind === 'deleted') continue
      if (entry.kind !== 'history') {
        skipped++
        continue
      }
      const url = new URL(entry.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        skipped++
        continue
      }
      const title = entry.title?.trim() || url.hostname
      const page = {
        title,
        url: url.href,
        site: url.hostname,
        search: `${title} ${url.href}`.toLowerCase(),
      }
      for (const [index, { dateMicros: micros }] of entry.visits.entries()) {
        if (micros > 0) visits.push({ key: `${id}:${index}`, micros, page })
      }
    } catch {
      skipped++
    }
  }
  return { visits, skipped }
}

export function filterVisits(visits: readonly Visit[], query: string, site: string, day: string) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  // Local midnight to local midnight also covers 23- and 25-hour days.
  const start = new Date(`${day}T00:00:00`)
  const from = start.getTime() * 1000
  const until = start.setDate(start.getDate() + 1) * 1000
  return visits.filter(
    (visit) =>
      (!site || visit.page.site === site) &&
      (!day || (visit.micros >= from && visit.micros < until)) &&
      terms.every((term) => visit.page.search.includes(term)),
  )
}
