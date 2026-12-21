import { check, Failure } from '../core/validation.ts'
import type { Call } from './remote.ts'

const type = process.env.SPACE_TYPE || 'com.nickthesick.at-fire-sync.space'
export const collection = type.slice(0, type.lastIndexOf('.')) + '.snapshot'
const policy = 'com.atproto.personalspace.policy'
export const scope = `atproto space:${type}?skey=firefox&collection=${collection}&manage=create`

export class SpaceFailure extends Failure {
  constructor(
    status: 403 | 409 | 503,
    readonly reason:
      | 'space_not_found'
      | 'reset_in_progress'
      | 'missing_generation'
      | 'recovery_key_mismatch'
      | 'missing_snapshot',
  ) {
    super(status)
  }
}

export function ref(did: string) {
  return `at:space/${did}/${type}/firefox`
}
export function isPersonal(
  result: { space?: string; policy?: { $type?: string } } | null,
  did: string,
) {
  return result?.space === ref(did) && result.policy?.$type === policy
}

export async function personal(call: Call, did: string, create = false) {
  const space = ref(did)
  let result = await call('getSpace', { space }, 'SpaceNotFound')
  const created = !result && create
  if (created) {
    await call('createSpace', { spaceType: type, skey: 'firefox', policy: { $type: policy } })
    result = await call('getSpace', { space })
  }
  if (result === null) throw new SpaceFailure(403, 'space_not_found')
  check(isPersonal(result, did), 403)
  return created
}
