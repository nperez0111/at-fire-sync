import type { Store } from '../../../src/core/store.ts'
import { Failure } from '../../../src/core/validation.ts'
import type { Call } from '../../../src/space/remote.ts'
import { result, testApp, testDevice } from '../../support/app.ts'
import { hawkAuthorization } from '../../support/hawk.ts'
import { space } from '../../support/space.ts'

export const did = 'did:plc:abcdefghijklmnopqrstuvwx'
export const kid = '1700000000000-abcdefghijklmnopqrstuv'
export const origin = 'https://storage.example.org'

export function syncApp(db: Store, call: Call) {
  const fault = { fail: false }
  const app = testApp(db, origin, {
    getRemote: async () => async (op, args) => {
      if (op === 'applyWrites' && fault.fail) throw new Failure(503)
      return call(op, args)
    },
  })
  return { app, fault }
}

export async function storage(db: Store, account: string, key: string) {
  const issue = await testDevice(db, origin, account, key)
  const pds = space(account, key)
  const { app, fault } = syncApp(db, pds.call)
  async function request(path: string, method = 'GET', data?: unknown, headers = {}) {
    const token = await issue()
    const full = `/1.5/${token.uid}${path}`
    const authorization = hawkAuthorization(token, method, full)
    return app.request(full, {
      method,
      headers: { authorization, ...headers },
      body: JSON.stringify(data),
    })
  }
  const run = async (...args: Parameters<typeof request>) => result(await request(...args))
  return { ...pds, db, fault, request, run }
}
