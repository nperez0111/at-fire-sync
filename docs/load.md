# Indexed Space benchmarks

Run from the repository root with dependencies installed. Both fixtures run
the production snapshot reader and writer against an in-memory PDS. They need
no network, credentials or application database.

```sh
ACCOUNTS=1 HISTORY_ROWS=40000 node test/load.ts
ACCOUNTS=8 node test/load.ts
corepack pnpm exec tsx test/benchmark.ts
```

`load.ts` defaults to four concurrent accounts, 12,000 history records per
account (maximum 40,000) and `PDS_LATENCY_MS=5` per call. Each payload is a
deterministic 731-byte opaque string. The smaller `benchmark.ts` mixes history
and bookmarks and defaults to zero simulated delay.

## What a 40,000-record history costs

One Linux arm64 run on Node 22.24.0, with a 31.37 MB profile. Phases share a
cache in the order shown. Seeding doesn't warm it. Bytes count JSON response
bodies and `applyWrites` requests, excluding headers, OAuth and HTTP overhead.
Calls include three parallel checks for Space policy, generation and head.

| Phase                    | Calls | Chunk GETs | Read bytes | Written bytes |
| ------------------------ | ----: | ---------: | ---------: | ------------: |
| Metadata                 |     3 |          0 |     39,211 |             0 |
| Newest 101, cold         |     5 |          2 |    150,307 |             0 |
| Newest 101, warm         |     3 |          0 |     39,211 |             0 |
| Edit one middle record   |     8 |          4 |    273,863 |       104,317 |
| Reopen edited record     |     3 |          0 |     39,375 |             0 |
| 100 scattered IDs        |   141 |        138 |  8,850,239 |             0 |
| Full read after sampling |   517 |        514 | 32,859,927 |             0 |
| Repeat full read         |     3 |          0 |     39,375 |             0 |

The biggest saving is avoiding unrelated reads. A cold full read previously
fetched 660 chunks for this fixture. Recent updates now fetch just the pages
overlapping the query. A scattered ID request is more expensive: many pages
can contain matches, and short fingerprints can produce extra candidates.
The reader checks actual IDs. A warm full read still parses every record.

The mixed benchmark wrote 69,601 bytes for one bookmark edit. Counts vary
slightly with compression and random chunk suffixes. Neither test predicts
production latency or throughput.

The harness checks request limits and verifies every persisted record with an
uncached read after timing. Use the [cluster tests](development.md) to check
coordination across processes; this benchmark isolates PDS work.
