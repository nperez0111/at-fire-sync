# Indexed Space benchmarks

Run from the repository root after [installing dependencies](development.md)
with Node.js 26 and the pinned pnpm version. Both fixtures run
the production snapshot reader and writer against an in-memory PDS. They need
no network, credentials or application database.

```sh
ACCOUNTS=1 HISTORY_ROWS=50000 pnpm guard tsx test/performance/load.ts
ACCOUNTS=8 pnpm guard tsx test/performance/load.ts
pnpm guard tsx test/performance/benchmark.ts
```

`load.ts` defaults to four concurrent accounts, 12,000 history records per
account and `PDS_LATENCY_MS=5` per call. Each payload is a
deterministic 731-byte opaque string. The smaller `benchmark.ts` mixes history
and bookmarks and defaults to zero simulated delay.

## Traffic regression tests

Run `pnpm test test/integration/space/traffic.test.ts` offline. Each test seeds 6,000
history records and 1,000 bookmarks with 731-byte payloads in a fresh cache
namespace. A 1 ms simulated delay exposes overlapping requests. The tests gate
traffic rather than elapsed time. These are ceilings per operation:

| Phase                           | Calls | Chunk GETs | Read bytes | Written bytes |
| ------------------------------- | ----: | ---------: | ---------: | ------------: |
| Metadata, warm recent or reopen |     3 |          0 |      4,000 |             0 |
| Newest 101 history rows, cold   |     9 |          6 |    220,000 |             0 |
| Cold bookmark edit              |    10 |          6 |    180,000 |       180,000 |
| 24 scattered history IDs        |    37 |         34 |  1,800,000 |             0 |
| First history churn batch       |    12 |          8 |    260,000 |       280,000 |
| Each of 15 subsequent batches   |     7 |          3 |    150,000 |       280,000 |

Each operation gets three checks plus chunk GETs and exactly one `applyWrites`
for a mutation. Metadata checks overlap; scattered reads must reach four to six
concurrent calls. Each churn batch updates and deletes adjacent old records
and inserts a new visit. After each workload, an uncached traversal checks the
entire profile, head version and exact set of reachable chunks against storage.

## What a 50,000-record history costs

One Linux arm64 run on Node 22.24.0, with a 39.22 MB profile. Phases share a
cache in the order shown. Seeding doesn't warm it. Bytes count JSON response
bodies and `applyWrites` requests, excluding headers, OAuth and HTTP overhead.
Calls include three parallel checks for Space policy, generation and head.

| Phase                    | Calls | Chunk GETs | Read bytes | Written bytes |
| ------------------------ | ----: | ---------: | ---------: | ------------: |
| Metadata                 |     3 |          0 |        823 |             0 |
| Newest 101, cold         |     8 |          5 |    165,911 |             0 |
| Newest 101, warm         |     3 |          0 |        823 |             0 |
| Edit one middle record   |     8 |          4 |    140,415 |       182,866 |
| Reopen edited record     |     3 |          0 |        819 |             0 |
| 100 scattered IDs        |   129 |        126 |  7,194,919 |             0 |
| Full read after sampling |   724 |        721 | 45,680,151 |             0 |
| Repeat full read         |   827 |        824 | 51,944,071 |             0 |

Recent updates read only the relevant index and data pages. Scattered IDs
can span many pages. The encoded profile exceeds the 48 MiB cache, so a
second full scan can evict pages before reaching them. Full restores remain
expensive. This fixture materializes the profile for comparison; the HTTP
restore path uses a disk spool to bound memory.

The mixed benchmark wrote 121,641 bytes for one bookmark edit. Counts vary
slightly with compression and random chunk suffixes. Neither test predicts
production latency or throughput.

The harness checks request limits and verifies every persisted record with an
uncached read after timing. Use the [cluster tests](development.md) to check
coordination across processes; this benchmark isolates PDS work.
