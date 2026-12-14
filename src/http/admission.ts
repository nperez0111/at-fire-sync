import { isIP } from 'node:net'
import { getRequestIP, type H3Event } from 'h3'
import { check } from '../core/validation.ts'

// Only enable behind a proxy that replaces (never appends) X-Real-IP.
export function source(event: H3Event, trust = process.env.TRUST_REAL_IP === '1') {
  const ip = trust && event.req.headers.get('x-real-ip')
  if (ip && ip.length <= 45 && !ip.includes('%') && isIP(ip)) return ip
  return getRequestIP(event) || 'direct'
}

type Limits = {
  seconds: number
  requests: number
  perSource: number
  active: number
  parallel: number
}

export function gate({ seconds, requests, perSource, active, parallel }: Limits) {
  let window = -1
  let total = 0
  let running = 0
  const counts = new Map<string, number>()
  const pending = new Map<string, number>()

  return (key: string, time = performance.now()) => {
    const current = Math.floor(time / (seconds * 1000))
    if (window !== current) {
      window = current
      total = 0
      counts.clear()
    }
    const used = counts.get(key) ?? 0
    const busy = pending.get(key) ?? 0
    check(used < perSource && busy < parallel, 429)
    check(total < requests && running < active, 503)
    // Only admitted keys allocate entries: at most `requests` counters and
    // `active` pending keys, including requests spanning window boundaries.
    counts.set(key, used + 1)
    pending.set(key, busy + 1)
    total++
    running++
    return () => {
      running--
      const left = pending.get(key)! - 1
      if (left) pending.set(key, left)
      else pending.delete(key)
    }
  }
}

// Reserve independent capacity for OAuth starts, browser/Firefox account
// requests and SyncStorage. A single client can sync several engines at once.
function budgets() {
  return {
    login: gate({ seconds: 60, requests: 60, perSource: 10, active: 12, parallel: 3 }),
    account: gate({ seconds: 10, requests: 1000, perSource: 100, active: 48, parallel: 12 }),
    storage: gate({ seconds: 10, requests: 600, perSource: 150, active: 24, parallel: 12 }),
  }
}

const services = new WeakMap<object, ReturnType<typeof budgets>>()

export function admit(service: object, lane: keyof ReturnType<typeof budgets>, event: H3Event) {
  let limits = services.get(service)
  if (!limits) {
    limits = budgets()
    services.set(service, limits)
  }
  return limits[lane](source(event))
}
