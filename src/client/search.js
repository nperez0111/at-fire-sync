// The picker silently clears its list on errors. Keep manual entry usable
// and retry a transient search outage once, only for the current query.
const status = document.querySelector('#search-status')
const input = document.querySelector('#handle')
input.addEventListener('input', () => {
  status.hidden = true
})

export async function searchHandles(url, signal) {
  const query = url.searchParams.get('q')
  const current = () => !signal.aborted && input.value === query
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!current()) throw new DOMException('Search superseded', 'AbortError')
    status.hidden = false
    status.textContent = attempt ? 'Retrying handle search…' : 'Searching for handles…'
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
        headers: { 'X-Client': location.hostname },
      })
      if (response.ok) {
        if (current()) status.hidden = true
        return response
      }
      if (response.status < 500) break
    } catch {
      if (!current()) break
    }
    if (!attempt) await new Promise((resolve) => setTimeout(resolve, 350))
  }
  if (current())
    status.textContent = 'Suggestions are unavailable. Enter your full handle to continue.'
  throw Error('Handle search unavailable')
}
