const relative = new Intl.RelativeTimeFormat('en')

export function recordedDate(seconds?: number) {
  if (!seconds) return
  const date = new Date(seconds * 1000)
  if (Number.isFinite(date.getTime())) return date
}

export function elapsed(date: Date, now: number) {
  const seconds = (date.getTime() - now) / 1000
  const age = Math.abs(seconds)
  if (age < 60) return 'just now'
  if (age < 3600) return relative.format(Math.trunc(seconds / 60), 'minute')
  if (age < 86400) return relative.format(Math.trunc(seconds / 3600), 'hour')
  if (age < 30 * 86400) return relative.format(Math.trunc(seconds / 86400), 'day')
  if (age < 365 * 86400) return relative.format(Math.trunc(seconds / (30 * 86400)), 'month')
  return relative.format(Math.trunc(seconds / (365 * 86400)), 'year')
}
