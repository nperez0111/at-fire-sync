# Spaces stale-write safety

**At most one publication can consume a given guard** on the reviewed Bluesky
PDS with one shared actor database, or on Cocoon when writes for a DID go
through one server instance. This is a source review of `com.atproto.space.applyWrites`
at the commits below. No credentials, live PDS requests or runtime race tests
were used. These results do not establish which code a hosted PDS runs.

## What protects the head

[Publication](../src/space/publication.ts) deletes the old guard, creates a
fresh guard and updates the head in one batch. If two writers start from the
same head, the second cannot delete the consumed guard. If a later operation
fails (for example, the new guard already exists), rollback restores the old
guard too. This assumes guard keys are never reused and all publishers follow
the protocol. An update checks **existence**, not the previous value.

Staging batches update the old guard before creating chunks. They can both
succeed while that guard exists, but cannot recreate it after rotation. A
failed publication does not roll back earlier staging requests. Both providers
notify **after** committing, so a request error alone does not prove rollback.

## Bluesky reference PDS · `1203daf786b8`

- The [Spaces handler][b-handler] passes the batch to [one actor transaction][b-actor].
  The [write loop][b-loop] reads the current CID before each operation, including
  prior changes in the batch. Missing delete and missing update throw
  `SpaceRecordNotFoundError`; create on an existing key throws
  `SpaceRecordAlreadyExistsError` before the SQL upsert.
- [The transaction wrapper][b-tx] rethrows failures. The [locked Kysely version][b-version]
  [rolls back on callback failure][k-tx] using [SQLite transaction statements][k-sql].
  Record changes, revision and operation log share that transaction.
- [Actor storage][b-db] uses SQLite. [SQLite serializes writers][isolation]:
  concurrent reads can overlap, but a stale snapshot cannot be promoted to a
  writer after another commit. The wrapper retries the **whole transaction**
  on [busy errors including `SQLITE_BUSY_SNAPSHOT`][b-retry], rechecking the
  guard. Retries are bounded; the loser may get a database error instead of
  a missing-record error.

## Cocoon · `8ebccff36d04`

- The [Spaces handler][c-handler] sends the prepared batch to
  [`commitSpaceWrites`][c-commit]. The [write loop][c-loop] looks up each
  record in order. Missing delete and missing update return `RecordNotFound`;
  duplicate create returns `RecordAlreadyExists` before the upsert.
- [`spaceWriteTx`][c-tx] passes the transaction handle to the store and returns
  the callback error. [Cocoon's pinned GORM][c-version] [rolls back on error][g-tx],
  so a late conflict undoes earlier record changes in that batch.
- `commitSpaceWrites` acquires a [per-DID mutex][c-lock] before opening the
  transaction and holds it through commit. **This lock is process-local.**
  Separate instances sharing storage do not share the mutex. The loop checks
  existence before deleting and checks the SQL error, not the affected row
  count. If two transactions can both read the old guard and the second delete
  succeeds with zero rows, that check alone cannot stop a stale head update.
  Cross-instance safety requires separate evidence for the deployment's
  write routing or database isolation.

[b-handler]: https://github.com/bluesky-social/atproto/blob/1203daf786b83f59bea5967a85b6982d0331d722/packages/pds/src/api/com/atproto/space/applyWrites.ts#L79-L128
[b-actor]: https://github.com/bluesky-social/atproto/blob/1203daf786b83f59bea5967a85b6982d0331d722/packages/pds/src/actor-store/actor-store.ts#L140-L155
[b-loop]: https://github.com/bluesky-social/atproto/blob/1203daf786b83f59bea5967a85b6982d0331d722/packages/pds/src/actor-store/space/transactor.ts#L223-L302
[b-tx]: https://github.com/bluesky-social/atproto/blob/1203daf786b83f59bea5967a85b6982d0331d722/packages/pds/src/db/db.ts#L58-L88
[b-version]: https://github.com/bluesky-social/atproto/blob/1203daf786b83f59bea5967a85b6982d0331d722/pnpm-lock.yaml#L2338-L2340
[k-tx]: https://github.com/kysely-org/kysely/blob/e17673f3e8cfb5723de15c7f532917d9f7f15a7d/src/kysely.ts#L901-L919
[k-sql]: https://github.com/kysely-org/kysely/blob/e17673f3e8cfb5723de15c7f532917d9f7f15a7d/src/dialect/sqlite/sqlite-driver.ts#L44-L54
[b-db]: https://github.com/bluesky-social/atproto/blob/1203daf786b83f59bea5967a85b6982d0331d722/packages/pds/src/actor-store/db/index.ts#L8-L16
[isolation]: https://www.sqlite.org/isolation.html
[b-retry]: https://github.com/bluesky-social/atproto/blob/1203daf786b83f59bea5967a85b6982d0331d722/packages/pds/src/db/util.ts#L53-L92
[c-handler]: https://github.com/haileyok/cocoon/blob/8ebccff36d04b016256de107368e301c9908f78c/server/handle_space_records.go#L335-L358
[c-commit]: https://github.com/haileyok/cocoon/blob/8ebccff36d04b016256de107368e301c9908f78c/server/handle_space_records.go#L86-L109
[c-loop]: https://github.com/haileyok/cocoon/blob/8ebccff36d04b016256de107368e301c9908f78c/server/space_store.go#L321-L389
[c-tx]: https://github.com/haileyok/cocoon/blob/8ebccff36d04b016256de107368e301c9908f78c/server/space_store.go#L31-L43
[c-version]: https://github.com/haileyok/cocoon/blob/8ebccff36d04b016256de107368e301c9908f78c/go.mod#L53
[g-tx]: https://github.com/go-gorm/gorm/blob/eabca1fa13dcf0acdd7d467300c4bd0414b1e0a2/finisher_api.go#L641-L661
[c-lock]: https://github.com/haileyok/cocoon/blob/8ebccff36d04b016256de107368e301c9908f78c/server/repo.go#L346-L352
