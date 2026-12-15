import { Store } from '../src/core/store.ts'
import { keys } from '../src/core/keys.ts'
import { hash } from '../src/core/crypto.ts'
import { check, Failure, https } from '../src/core/validation.ts'
import { oauthClient } from '../src/oauth/client.ts'
import { scope } from '../src/space/personal.ts'
import { ProviderFailure, remote } from '../src/space/remote.ts'
import { convert } from './convert-space.ts'

async function run() {
  const [mode = 'check', only, ...extra] = process.argv.slice(2)
  check(
    !extra.length &&
      (mode === 'check' || mode === 'apply' || mode === 'cleanup' || mode === 'rollback'),
  )
  check(mode === 'check' || process.env.SYNC_OFFLINE === 'yes')
  const origin = https(process.env.ORIGIN ?? '')
  const path = process.env.DB
  check(path && path.startsWith('/') && !process.env.DATABASE_URL)
  const db = new Store(path)
  try {
    check(await db.get(keys.oauthSigningKey))
    const oauth = await oauthClient(db, origin, scope)
    let matched = 0
    for (const key of await db.keys(keys.link.prefix, keys.link.end)) {
      const did = key.slice(keys.link.prefix.length)
      const account = hash(did).slice(0, 16)
      if (only && account !== only) continue
      matched++
      try {
        const link = await db.get(key)
        check(
          link?.did === did && link.origin === origin && !(await db.get(keys.resetPending(did))),
          409,
        )
        check(await db.get(keys.at(did)), 401)
        // A large profile can take longer than one interactive request budget.
        let renew = 0
        let session: ReturnType<typeof remote>
        const result = await convert(
          db,
          async (...args) => {
            if (Date.now() >= renew) {
              renew = Date.now() + 25000
              session = remote(oauth, did)
            }
            return (await session)(...args)
          },
          link,
          mode,
        )
        console.log(account, result)
      } catch (error) {
        // SDK errors can include identifiers or provider responses.
        console.error(
          account,
          'blocked',
          error instanceof ProviderFailure
            ? error.reason
            : error instanceof Failure
              ? error.status
              : 'grant-or-transport',
        )
        process.exitCode = 1
      }
    }
    check(matched)
  } finally {
    await db.close()
  }
}

await run().catch(() => {
  console.error('Conversion stopped. Check arguments, offline flag, database, key and origin.')
  process.exitCode = 1
})
