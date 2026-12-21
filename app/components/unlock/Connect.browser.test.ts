import { expect, onTestFinished, test, vi } from 'vitest'
import { connectFirefox, newKey } from '../../../src/client/signin'
import { derive } from '../../../src/client/keys.js'
import { inspectTrust, stopTrust, unseal } from '../../../src/client/library-trust'
import { clearRecoverySession } from '../../../src/client/session.js'
import { deliver, firefox } from '../../../src/client/webchannel.js'

vi.mock('../../../src/client/webchannel.js', () => ({
  firefox: vi.fn(async () => ({ ok: true })),
  deliver: vi.fn(),
}))
vi.mock('../../../src/client/keys.js', async (original) => ({
  ...(await original<typeof import('../../../src/client/keys.js')>()),
  encrypt: async () => 'fixture',
}))

test.each([false, true])(
  'Firefox setup saves access unless locked during setup: %s',
  async (lock) => {
    const value = newKey()
    const did = `did:plc:${crypto.randomUUID()}`
    const workspace = {
      did,
      binding: 'session',
      trustBinding: 'link',
      keyId: (await derive(value.match(/^(\d+)-(.+)$/))).kid,
    }
    onTestFinished(async () => {
      vi.unstubAllGlobals()
      clearRecoverySession()
      await stopTrust(did, true)
    })
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/begin') return Response.json({ did, uid: 'user', transaction: 'setup' })
      if (lock) await stopTrust(did, true)
      return Response.json({ workspace, wrappingKey: btoa('a'.repeat(32)) })
    })
    await connectFirefox(value, vi.fn(), new AbortController().signal)
    expect(vi.mocked(firefox).mock.calls.at(-2)?.[1]).toEqual({ uid: 'user' })
    expect(vi.mocked(deliver).mock.calls.at(-1)?.[0]).toEqual({ uid: 'user' })
    const { saved } = await inspectTrust(workspace)
    if (lock) {
      expect(saved).toBeUndefined()
      expect(localStorage.getItem('at-fire-sync:recovery')).toBeNull()
    } else expect(await unseal(workspace, saved!)).toBe(value)
  },
)
