import { ref } from 'vue'

interface Actor {
  handle: string
  avatar?: string
}

function handlePrefix(value: string) {
  // Stop sharing prefixes before a user finishes typing a possible key.
  return /^[a-zA-Z0-9.-]{1,253}$/.test(value) && !/\d{13}-/.test(value)
}

function suggestions(data: unknown): Actor[] {
  if (!data || typeof data !== 'object' || !('actors' in data) || !Array.isArray(data.actors)) {
    throw new Error('Invalid search response')
  }
  const actors: Actor[] = []
  for (const actor of data.actors) {
    if (typeof actor?.handle !== 'string' || !handlePrefix(actor.handle)) continue
    const avatar = actor.avatar
    actors.push({
      handle: actor.handle,
      avatar:
        typeof avatar === 'string' && avatar.startsWith('https://cdn.bsky.app/')
          ? avatar
          : undefined,
    })
    if (actors.length === 4) break
  }
  return actors
}

export function useHandleSearch() {
  const actors = ref<Actor[]>([])
  const message = ref('')
  const count = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined

  function clear() {
    clearTimeout(timer)
    controller?.abort()
    actors.value = []
    message.value = ''
    count.value = ''
  }

  function search(value: string) {
    clear()
    const query = value.trim().replace(/^@/, '')
    if (!handlePrefix(query)) return
    const url = new URL('https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead')
    url.searchParams.set('q', query)
    url.searchParams.set('limit', '4')
    controller = new AbortController()
    const { signal } = controller
    timer = setTimeout(() => request(false), 150)

    async function request(retry: boolean) {
      if (retry) message.value = 'Retrying handle search…'
      try {
        const response = await fetch(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
          referrerPolicy: 'no-referrer',
          credentials: 'omit',
        })
        if (response.ok) {
          const results = suggestions(await response.json())
          if (signal.aborted) return
          actors.value = results
          message.value = ''
          count.value =
            results.length === 1
              ? '1 suggestion available'
              : results.length
                ? `${results.length} suggestions available`
                : 'No suggestions'
          return
        }
        if (response.status >= 500) throw new Error('Search unavailable')
      } catch {
        if (signal.aborted) return
        if (!retry) {
          timer = setTimeout(() => request(true), 350)
          return
        }
      }
      if (!signal.aborted)
        message.value = 'Suggestions are unavailable. Enter your full handle to continue.'
    }
  }
  return { actors, message, count, search, clear }
}
