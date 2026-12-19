export function webLink(url: string) {
  try {
    const parsed = new URL(url)
    if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password)
      return parsed
  } catch {
    // Synced bookmarks can include non-web targets.
  }
}

function protocol(value: string) {
  return /^([a-z][a-z0-9+.-]*):/i
    .exec(value.trimStart().replace(/[\r\n\t]/g, ''))?.[1]
    ?.toLowerCase()
}

export function bookmarkDisplay(title: string, url: string) {
  const link = webLink(url)
  const scheme = protocol(url)
  const bookmarklet = scheme === 'javascript'
  const saved = title.trim()
  const useTitle = saved && (link || saved !== url.trim()) && protocol(saved) !== 'javascript'
  return {
    link,
    bookmarklet,
    title: useTitle
      ? saved
      : bookmarklet
        ? 'Untitled bookmarklet'
        : link?.hostname || 'Untitled bookmark',
    detail:
      link?.hostname ||
      (bookmarklet
        ? 'Bookmarklet'
        : scheme && scheme.length <= 16
          ? `${scheme}: link`
          : 'Saved link'),
  }
}

export const destinations = {
  Bluesky: 'https://bsky.app/intent/compose?text=',
  Semble: 'https://semble.so/url?id=',
  Kipclip: 'https://kipclip.com/save?url=',
}

export function handoff(destination: keyof typeof destinations, url: string) {
  if (!webLink(url)) throw new Error('Expected a web link')
  return destinations[destination] + encodeURIComponent(url)
}
