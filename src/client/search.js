// The picker silently clears its list on errors. Keep manual entry usable
// and retry a transient search outage once, only for the current query.
// The build injects searchHandles into the single login picker’s fetch call.
let picker

export function connectSearch(input, report) {
  const clear = () => report('')
  input.addEventListener('input', clear)
  picker = { input, report }
  return () => {
    input.removeEventListener('input', clear)
    picker = undefined
  }
}

export async function searchHandles(url, signal) {
  const query = url.searchParams.get('q')
  const handle = query.trim().replace(/^@/, '')
  if (!handle) return Response.json({ actors: [] })
  url.searchParams.set('q', handle)
  const active = picker
  const current = () => !signal.aborted && active === picker && active?.input.value === query
  signal.addEventListener(
    'abort',
    () => {
      if (active === picker) active.report('')
    },
    { once: true },
  )
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!current()) throw new DOMException('Search superseded', 'AbortError')
    if (attempt) active.report('Retrying handle search…')
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
        referrerPolicy: 'no-referrer',
      })
      if (response.ok) {
        if (current()) active.report('')
        return response
      }
      if (response.status < 500) break
    } catch {
      if (!current()) throw new DOMException('Search superseded', 'AbortError')
    }
    if (!attempt) await new Promise((resolve) => setTimeout(resolve, 350))
  }
  if (current()) {
    active.report('Suggestions are unavailable. Enter your full handle to continue.')
  }
  // An error makes the picker abort its controller and hide the fallback hint.
  return Response.json({ actors: [] })
}
