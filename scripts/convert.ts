import { Store } from '../src/core/store.ts'
import { hash } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { check, https } from '../src/core/validation.ts'
import { oauthClient } from '../src/oauth/client.ts'
import { requireSpaceGrant } from '../src/oauth/preflight.ts'
import { scope } from '../src/space/personal.ts'
import { ProviderFailure, remote } from '../src/space/remote.ts'
import { convert, recover } from './convert-space.ts'
import { batchesClear, inventory, MissingScope, recoverySucceeded } from './inventory.ts'

async function run() {
  const recovery = process.argv[2] === 'recover'
  const deferred = process.env.DEFER_ACCOUNTS?.split(',') ?? []
  const [mode = 'check', only, ...extra] = process.argv.slice(recovery ? 3 : 2)
  check(
    !extra.length &&
      (mode === 'check' ||
        mode === 'apply' ||
        mode === 'cleanup' ||
        mode === 'rollback' ||
        mode === 'ready'),
  )
  check(process.env.SYNC_OFFLINE === 'yes')
  const origin = https(process.env.ORIGIN ?? '')
  const path = process.env.DB
  check(path && path.startsWith('/') && !process.env.DATABASE_URL)
  const db = new Store(path)
  try {
    check(await db.get(keys.oauthSigningKey))
    const oauth = await oauthClient(db, origin, scope)
    const scoped = {
      async restore(did: string) {
        const session = await oauth.restore(did)
        check(session.did === did, 403)
        try {
          await requireSpaceGrant(session)
        } catch (error) {
          if (error instanceof ProviderFailure && error.reason === 'authorization')
            throw new MissingScope()
          throw error
        }
        return session
      },
    }
    function connection(did: string): Awaited<ReturnType<typeof remote>> {
      // A large profile can take longer than one interactive request budget.
      let renew = 0
      let session: ReturnType<typeof remote>
      return async (...args) => {
        if (Date.now() >= renew) {
          renew = Date.now() + 25000
          session = remote(scoped, did)
        }
        return (await session)(...args)
      }
    }
    if (recovery) {
      check(only && !deferred.length && (await batchesClear(db)))
      const account = hash(only).slice(0, 16)
      const result = await recover(
        db,
        connection(only),
        only,
        origin,
        mode === 'ready' ? 'check' : mode,
        (report) => console.log(account, report),
      )
      console.log(account, result)
      if (!recoverySucceeded(mode, result)) process.exitCode = 1
      return
    }
    const ok = await inventory(
      db,
      origin,
      mode,
      only,
      (link, account, operation) =>
        convert(db, connection(link.did), link, operation, (report) =>
          console.log(account, JSON.stringify(report)),
        ),
      deferred,
      scoped.restore,
    )
    if (!ok) process.exitCode = 1
  } finally {
    await db.close()
  }
}

await run().catch(() => {
  console.error(
    'Conversion stopped. Check arguments, offline flag, database, key, origin, grant and recovery status.',
  )
  process.exitCode = 1
})
