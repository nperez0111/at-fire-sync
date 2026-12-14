# Offline history load test

Run from the repository root with dependencies already installed. Each command
starts a fresh process with an empty chunk cache. `test/load.ts` injects an
in-memory PDS; it uses no network, credentials, server or database.

```sh
ACCOUNTS=1 HISTORY_ROWS=40000 node test/load.ts
ACCOUNTS=4 HISTORY_ROWS=10000 node test/load.ts
node test/load.ts
ACCOUNTS=8 node test/load.ts
```

Defaults: four concurrent accounts, 12,000 history rows per account, and
`PDS_LATENCY_MS=5` per simulated call. Set it to `0` to omit the timer; peak
pending calls then measures synchronous dispatch rather than network concurrency.
The fixture accepts 1–40,000 rows per account. Each payload is a deterministic
731-byte opaque string. The production encoder supplies chunk boundaries and
random upload suffixes. Seeding bypasses cache insertion.

Each phase starts one `open` per account together and waits for all accounts:
cold read, repeat read, open and commit a same-length middle-row edit, then
reopen. The harness checks account routing, cold chunk counts, write limits,
and revision and row contents via an uncached read after timing. It exits
nonzero on failure. JSON byte counts cover simulated read responses and
`applyWrites` requests. Timings include JSON sizing, validation and cache work;
they exclude seeding, final verification, HTTP, OAuth, and Sync handlers.

## Baseline before cache and generation changes

One run per command, Linux arm64, Node 22.24.0, 5 ms simulated latency.
Times are wall milliseconds for the whole phase. RSS is the process high-water
mark through reopen, including fixture construction and the simulated PDS.
Scheduling, GC and eviction order can vary; these are examples, not thresholds.

| Accounts × rows | Cold ms | Repeat ms | Edit ms | Reopen ms | Cold / repeat chunk GETs | Peak pending calls | Peak RSS MiB |
| --------------- | ------: | --------: | ------: | --------: | -----------------------: | -----------------: | -----------: |
| 1 × 40,000      |   1,027 |       147 |     329 |       138 |                  660 / 0 |                  6 |          417 |
| 4 × 10,000      |     477 |       179 |     279 |        93 |                  663 / 0 |                 24 |          350 |
| 4 × 12,000      |     550 |       240 |     579 |       237 |                  794 / 0 |                 24 |          457 |
| 8 × 12,000      |     701 |       784 |   1,358 |       841 |            1,588 / 1,588 |                 48 |          517 |

The 40,000-row history occupied 31,217,781 of 33,554,432 profile bytes.
Its repeat read needed only policy and head (47,266 bytes), but still decoded,
parsed and validated the full history. The edit wrote 112,231 bytes. Across
eight accounts edits wrote 683,571 bytes total despite reading 99,885,424 bytes.
Six chunk workers per open allowed 48 outstanding calls across eight accounts.

## Reading cache hits first

Four 12,000-row histories fit just below the shared 48 MiB base64 cache budget;
eight need about 95 MiB. Scanning in manifest order can evict the cached tail
while refetching the beginning. In the eight-account run the repeat read cost
as much traffic as cold.

`restore` now consumes cache hits before misses without increasing the memory
cap. With generation checks enabled, the eight-account run used 1,588 chunk
GETs (99,886,432 bytes total) cold and 784 (49,576,068 bytes) on repeat.
Uncached verification passed. The repeat read took 1,308 ms versus 1,091 ms
cold: the saving was in network traffic, not elapsed time.

Processing hits first can delay the first network request. This simulator
doesn't model mixed profile sizes, provider throttling or bandwidth limits.
