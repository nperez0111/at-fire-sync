// The picker silently clears its list on errors. Keep manual entry usable
// and retry a transient search outage once, only for the current query.
const status = document.querySelector('#search-status')
const input = document.querySelector('#handle')
input.addEventListener('input', () => {
  status.hidden = true
})

export async function searchHandles(url, signal) {
  const query = url.searchParams.get('q')
  const handle = query.trim().replace(/^@/, '')
  if (!handle) return Response.json({ actors: [] })
  url.searchParams.set('q', handle)
  const current = () => !signal.aborted && input.value === query
  signal.addEventListener(
    'abort',
    () => {
      status.hidden = true
    },
    { once: true },
  )
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!current()) throw new DOMException('Search superseded', 'AbortError')
    if (attempt) {
      status.hidden = false
      status.textContent = 'Retrying handle search…'
    }
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
        referrerPolicy: 'no-referrer',
      })
      if (response.ok) {
        if (current()) status.hidden = true
        return response
      }
      if (response.status < 500) break
    } catch {
      if (!current()) throw new DOMException('Search superseded', 'AbortError')
    }
    if (!attempt) await new Promise((resolve) => setTimeout(resolve, 350))
  }
  if (current()) {
    status.hidden = false
    status.textContent = 'Suggestions are unavailable. Enter your full handle to continue.'
  }
  // An error makes the picker abort its controller and hide the fallback hint.
  return Response.json({ actors: [] })
}
