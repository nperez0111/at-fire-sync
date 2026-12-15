import { Store } from '../src/core/store.ts'
import { keys } from '../src/core/keys.ts'
import { check, https } from '../src/core/validation.ts'
import { oauthClient } from '../src/oauth/client.ts'
import { requireSpaceGrant } from '../src/oauth/preflight.ts'
import { scope } from '../src/space/personal.ts'
import { remote } from '../src/space/remote.ts'
import { convert } from './convert-space.ts'
import { inventory } from './inventory.ts'

async function run() {
  const [mode = 'check', only, ...extra] = process.argv.slice(2)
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
        await requireSpaceGrant(session)
        return session
      },
    }
    const ok = await inventory(db, origin, mode, only, async (link, account, operation) => {
      // A large profile can take longer than one interactive request budget.
      let renew = 0
      let session: ReturnType<typeof remote>
      return convert(
        db,
        async (...args) => {
          if (Date.now() >= renew) {
            renew = Date.now() + 25000
            session = remote(scoped, link.did)
          }
          return (await session)(...args)
        },
        link,
        operation,
        (report) => console.log(account, report),
      )
    })
    if (!ok) process.exitCode = 1
  } finally {
    await db.close()
  }
}

await run().catch(() => {
  console.error('Conversion stopped. Check arguments, offline flag, database, key and origin.')
  process.exitCode = 1
})
