import { Failure } from '../core/validation.ts'
import { lookupHandle } from '../account/handle.ts'
import { render } from '../http/render.ts'
import type { Service } from '../app/service.ts'
import { ProviderFailure } from '../storage/remote.ts'
import { scope } from '../storage/spaces.ts'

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
  try {
    await requireSpaceGrant(session)
    if (flow !== 'pair' || db.get('link:' + session.did))
      void lookupHandle({ db, oauth }, session.did).catch(() => {})

    const call = await getRemote(oauth, session.did)
    const space = `at:space/${session.did}/${requested.pathname}/${requested.searchParams.get('skey')}`
    const result = await call('getSpace', { space }, 'SpaceNotFound')
    // A new account has no Space yet. Only /finish may create it.
    if (result === null) {
      db.del('existing:' + session.did)
      return
    }
    if (result?.space === space && result.policy?.$type === 'com.atproto.personalspace.policy') {
      if (flow !== 'pair' && !db.get('link:' + session.did)) {
        const page = await call('listRecords', {
          space,
          repo: session.did,
          collection: requested.searchParams.get('collection'),
          limit: 1,
          excludeValues: true,
        })
        if (!Array.isArray(page?.records)) throw new ProviderFailure('unavailable')
        db.set('existing:' + session.did, !!(page.records.length || page.cursor), 600)
      }
      return
    }
    throw new ProviderFailure('unavailable')
  } catch (error) {
    const denied =
      error instanceof ProviderFailure
        ? error.reason === 'authorization'
        : error instanceof Failure && [401, 403].includes(error.status)
    const message = denied
      ? 'Sign in again and allow AT Fire Sync to create and access your Firefox Space.'
      : 'Check that your AT account provider supports Spaces and try again later.'
    const retry =
      flow === 'mobile' ? 'Restart sign-in from Firefox.' : `<a href="/${flow}">Try again</a>`
    return render(
      `<section class="sheet"><h1>Could not access your Firefox Space</h1>
       <p>${message}</p>${retry} · <a href="/setup">Setup guide</a></section>`,
      '',
      denied ? 403 : 503,
    )
  }
}
