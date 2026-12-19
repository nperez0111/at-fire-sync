import { afterEach, expect, test, vi } from 'vitest'
import { capturePairing, takePairing } from './fragment'

function open(path: string) {
  const location = new URL(path, 'https://sync.example')
  const events = new EventTarget()
  const history = {
    replaceState(state: unknown, _: string, url?: string | URL | null) {
      expect(state).toBeNull()
      location.href = new URL(String(url), location).href
    },
  }
  capturePairing({ location, history, addEventListener: events.addEventListener.bind(events) })
  return { location, events }
}

afterEach(() => {
  takePairing()
  vi.useRealTimers()
})

test('phone handoff preserves the native query and gives the scan just one claim', () => {
  const path = '/pair/supp?state=a%2Bb&scope=profile+sync'
  const { location } = open(path + '#channel_id=fixture&channel_key=example')
  expect(location.href).toBe('https://sync.example' + path)
  expect(takePairing()).toEqual({ id: 'fixture', key: 'example' })
  expect(takePairing()).toBeUndefined()
})

test('desktop pairing discards the fragment and ordinary anchors still work', () => {
  expect(open('/pair#channel_id=fixture&channel_key=example').location.hash).toBe('')
  expect(takePairing()).toBeUndefined()
  expect(open('/setup#profile-limit').location.hash).toBe('#profile-limit')
})

test('sign-in discards inherited pairing credentials without losing the return destination', () => {
  const path = '/signin?returnTo=%2Fpair'
  for (const hash of ['#channel_id=fixture&channel_key=example', '#channel_key=example']) {
    expect(open(path + hash).location.href).toBe('https://sync.example' + path)
    expect(takePairing()).toBeUndefined()
  }
  expect(open('/signin#handle').location.hash).toBe('#handle')
})

test('leaving or waiting out a scan drops unclaimed credentials', () => {
  vi.useFakeTimers()
  const url = '/pair/supp/#channel_id=fixture&channel_key=example'
  open(url).events.dispatchEvent(new Event('pagehide'))
  expect(takePairing()).toBeUndefined()
  open(url)
  vi.advanceTimersByTime(120_000)
  expect(takePairing()).toBeUndefined()
})
