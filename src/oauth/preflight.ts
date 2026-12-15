import { accountTransaction } from '../account/transaction.ts'
import { Failure } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { startLookup } from '../account/handle.ts'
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

// Only /finish may create a Space. A missing Space and a confirmed empty
// collection are the only results that allow first setup.
export async function inspectSpace({ oauth, getRemote }: Service, did: string, list = true) {
  const call = await getRemote(oauth, did)
  const space = ref(did)
  const result = await call('getSpace', { space }, 'SpaceNotFound')
  if (result === null) return false
  if (!isPersonal(result, did)) throw new ProviderFailure('unavailable')
  if (!list) return
  const page = await call('listRecords', {
    space,
    repo: did,
    collection,
    limit: 1,
    excludeValues: true,
  })
  if (!Array.isArray(page?.records)) throw new ProviderFailure('unavailable')
  if (page.cursor !== undefined && (typeof page.cursor !== 'string' || !page.cursor))
    throw new ProviderFailure('unavailable')
  return page.records.length > 0 || page.cursor !== undefined
}

export async function preflight(
  service: Service,
  session: Session,
  flow: 'mobile' | 'pair' | 'signin',
) {
  const started = Date.now()
  const { oauth, db } = service
  const { did } = session
  try {
    await requireSpaceGrant(session)
    const linked = await db.get(keys.link(did))
    if (flow !== 'pair' || linked) await startLookup({ db, oauth }, did)
    const list = flow !== 'pair' && !linked
    const existing = await inspectSpace(service, did, list)
    if (list)
      await accountTransaction(db, did, async () => {
        if (
          started > ((await db.get(keys.deletedAt(hash(did)))) ?? -1) &&
          started > ((await db.get(keys.resetAt(did))) ?? -1)
        ) {
          const key = keys.existing(did)
          if (existing) await db.set(key, true, 600)
          // One redirect only. Never overwrite a concurrent /finish mismatch.
          else if ((await db.get(key)) !== true) await db.set(key, 'empty', 10)
        }
      })
  } catch (error) {
    const denied =
      error instanceof ProviderFailure
        ? error.reason === 'authorization'
        : error instanceof Failure && [401, 403].includes(error.status)
    return denied ? 'denied' : 'unavailable'
  }
}
