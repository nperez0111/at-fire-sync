import { Failure } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { lookupHandle } from '../account/handle.ts'
import type { Service } from '../app/service.ts'
import { ProviderFailure } from '../space/remote.ts'
import { scope, ref, collection, isPersonal } from '../space/personal.ts'

type Session = Awaited<ReturnType<Service['oauth']['callback']>>['session']
const requested = new URL(scope.split(' ')[1])
requested.searchParams.sort()

function grantsSpace(token: string, did: string) {
  if (!token.startsWith('space:') || !URL.canParse(token)) return false
  const granted = new URL(token)
  // The PDS can expand the implicit personal Space owner on consent.
  const owners = granted.searchParams.getAll('authority')
  if (owners.length > 1 || (owners.length === 1 && owners[0] !== did)) return false
  granted.searchParams.delete('authority')
  granted.searchParams.sort()
  return granted.href === requested.href
}

export async function requireSpaceGrant(session: Session) {
  const granted = (await session.getTokenInfo()).scope?.split(' ')
  if (!granted?.includes('atproto') || !granted.some((token) => grantsSpace(token, session.did)))
    throw new ProviderFailure('authorization')
}

export async function preflight(
  { oauth, getRemote, db }: Service,
  session: Session,
  flow: 'mobile' | 'pair' | 'signin',
) {
  const started = Date.now()
  try {
    await requireSpaceGrant(session)
    const linked = db.get(keys.link(session.did))
    if (flow !== 'pair' || linked) void lookupHandle({ db, oauth }, session.did).catch(() => {})

    const call = await getRemote(oauth, session.did)
    const space = ref(session.did)
    const result = await call('getSpace', { space }, 'SpaceNotFound')
    // A new account has no Space yet. Only /finish may create it.
    if (result === null) {
      db.del(keys.existing(session.did))
      return
    }
    if (isPersonal(result, session.did)) {
      if (flow !== 'pair' && !linked) {
        const page = await call('listRecords', {
          space,
          repo: session.did,
          collection,
          limit: 1,
          excludeValues: true,
        })
        if (!Array.isArray(page?.records)) throw new ProviderFailure('unavailable')
        if (started > (db.get(keys.deletedAt(hash(session.did))) ?? -1))
          db.set(keys.existing(session.did), !!(page.records.length || page.cursor), 600)
      }
      return
    }
    throw new ProviderFailure('unavailable')
  } catch (error) {
    const denied =
      error instanceof ProviderFailure
        ? error.reason === 'authorization'
        : error instanceof Failure && [401, 403].includes(error.status)
    return denied ? 'denied' : 'unavailable'
  }
}
