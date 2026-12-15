import { withSyncLock } from '../src/account/transaction.ts'
import { createService } from '../src/app/service.ts'
import { hash } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import type { Store } from '../src/core/store.ts'
import { check } from '../src/core/validation.ts'
import type { Link } from '../src/firefox/link.ts'
import { maintainSpace } from '../src/space/maintenance.ts'

export async function maintenanceLink(db: Store, did: string, origin: string) {
  const link: Link | undefined = await db.get(keys.link(did))
  check(link?.did === did && link.origin === origin && !(await db.get(keys.resetPending(did))), 409)
  // The offline converter can still need chunks unreachable from the current head.
  const linked = 'convert3:' + hash(JSON.stringify([did, link.generation]))
  const recovery = 'convert3:recover:' + hash(did)
  check((await db.get(linked)) === undefined && (await db.get(recovery)) === undefined, 409)
  return link
}

async function main() {
  const { SYNC_DID: did } = process.env
  const args = process.argv.slice(2)
  check(did && (args.length === 0 || (args.length === 1 && args[0] === '--apply')))
  check(process.env.DATABASE_URL || process.env.DB)
  const { db, origin, oauth, getRemote } = await createService({ maintenance: false })
  try {
    const report = await withSyncLock(db, did, async () => {
      const link = await maintenanceLink(db, did, origin)
      return maintainSpace(await getRemote(oauth, did), link, args[0] === '--apply')
    })
    console.log(JSON.stringify(report))
    if (report.incomplete) process.exitCode = 1
  } finally {
    await db.close()
  }
}

if (import.meta.main) {
  main().catch(() => {
    console.error(
      'Space maintenance failed. Check SYNC_DID, service configuration and pending conversions; rerun without --apply to inspect.',
    )
    process.exitCode = 1
  })
}
