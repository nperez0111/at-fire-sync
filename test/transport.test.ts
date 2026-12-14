import { promises as dns } from 'node:dns'
import { afterEach, expect, test, vi } from 'vitest'
import { secureFetch } from '../src/core/transport.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test.each([
  'http://pds.transport-check.org',
  'https://pds.transport-check.org:8443',
  'data:text/plain,hello',
  'https://127.1',
  'https://169.254.169.254',
  'https://[::1]',
  'https://[::ffff:10.0.0.1]',
])('rejects disallowed URL %s before DNS', async (url) => {
  await expect(secureFetch(url)).rejects.toThrow(/protocol|port|hostname|not allowed/i)
})

test.each([
  ['10.0.0.1', ''],
  ['169.254.169.254', ''],
  ['100.100.100.200', ''],
  ['', 'fd00:ec2::254'],
  ['', 'fe80::1'],
  ['', '::ffff:192.168.1.1'],
])('rejects non-public DNS answers at connect time (%s %s)', async (v4, v6) => {
  vi.spyOn(dns.Resolver.prototype, 'resolve4').mockResolvedValue(v4 ? [v4] : [])
  vi.spyOn(dns.Resolver.prototype, 'resolve6').mockResolvedValue(v6 ? [v6] : [])
  await expect(secureFetch('https://pds.transport-check.org')).rejects.toMatchObject({
    cause: { message: expect.stringContaining('non-unicast') },
  })
})

test('forces redirect errors on signed requests and limits bodies without Content-Length', async () => {
  vi.resetModules()
  const send = vi.fn(async (_request: Request) => new Response(new Uint8Array(1_000_001)))
  vi.stubGlobal('fetch', send)
  const { secureFetch } = await import('../src/core/transport.ts')
  const response = await secureFetch(
    new Request('https://pds.transport-check.org', { headers: { DPoP: 'proof' } }),
    { redirect: 'follow' },
  )
  const [request] = send.mock.calls[0]
  expect(request.headers.get('DPoP')).toBe('proof')
  expect(request.redirect).toBe('error')
  await expect(response.arrayBuffer()).rejects.toThrow('Response too large')
})
