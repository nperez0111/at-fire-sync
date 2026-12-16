# AT Fire Sync production alerts

These example OpenObserve alerts use the `at_fire_sync` log stream and a
dedicated ntfy publisher with write-only access to a monitoring topic.

## Route

In **default**, HTTP template `at-fire-sync-summary` has this body:

```text
AT Fire Sync: {alert_name}. Check the last five minutes of at_fire_sync logs.
```

HTTP alert destination `at-fire-sync-ntfy` uses that template:

- POST `https://ntfy.example.com/<monitoring-topic>` using a reachable HTTPS endpoint.
- Set `Authorization: Bearer <dedicated-publisher-token>` in the destination
  only. Set `Priority: 4` and `Title: AT Fire Sync`.
- Keep the topic and token out of source control and exported configuration.
  Send only the summary, without matching rows.

## Scheduled SQL rules

All three **Logs** alerts evaluate the previous **5 minutes** every minute,
silence repeats for **15 minutes** and use `at-fire-sync-ntfy`. Thresholds
apply to the **number of rows returned**. Review them against normal traffic.

### `at-fire-sync-5xx` — at least 3 rows

```sql
SELECT _timestamp, area, status FROM "at_fire_sync"
WHERE service_name = 'at-fire-sync' AND event = 'request'
  AND status BETWEEN 500 AND 599
```

Group by `area` and `status` when investigating. Check corresponding Space
and SQLite events. Counting only requests avoids counting a Space failure twice.

### `at-fire-sync-space-latency` — at least 3 rows

```sql
SELECT _timestamp, operation, workload, chunk_gets, duration_ms FROM "at_fire_sync"
WHERE service_name = 'at-fire-sync' AND event = 'space'
  AND duration_ms >= 5000
```

Compare reads and writes. Inspect `queue_ms`, `restore_ms`, `snapshot_ms`
and `publish_ms` to locate the delay. A single slow cold start won't trigger.

Compare `read_bytes`, `written_bytes` and `chunk_gets` within each workload:
`metadata`, `point`, `scattered` (multiple IDs), `range` (bounded or paged),
`restore` (unbounded listing), `mutation`, `batch` and `clear`. These describe
request shape, not whether a client finished downloading. `provider_failure`
distinguishes quota, rate, authorization and availability failures.
For thrown errors, `failure_stage` separates session restore, snapshot opening,
execution and diagnostics. Failed restores and opens include elapsed time.
`remote_op`, `remote_ms` and `remote_failure` identify the failing remote call
and phase (including cancellation, timeout, body read or JSON decoding).
`remote_network` groups recognized socket and DNS errors, including those
wrapped by OAuth. `remote_status` is the upstream HTTP status when received: e.g. `502` with
`decode` means the gateway response could not be decoded as a JSON object.
Missing remote fields can indicate a local check rather than a failed RPC.
`cleanup_calls` counts separate post-publication delete requests; investigate
repeated `cleanup_incomplete` with the [maintenance command](operations.md#inspect-and-reclaim-a-format-3-space).

On each replica, compare high `queue_ms` with minute-level `postgres` events.
`lock_peak` counts simultaneous checked-out lock sessions, `lock_pool_max_ms`
measures the longest checkout including connection setup, and
`lock_pool_failures` counts failed checkouts. Low checkout time with high
queue time suggests account contention rather than pool exhaustion.

### `at-fire-sync-sqlite` — at least 1 row

```sql
SELECT _timestamp, event, failures FROM "at_fire_sync"
WHERE service_name = 'at-fire-sync'
  AND ((event = 'sqlite' AND failures > 0) OR event = 'sqlite_maintenance_failed')
```

Check disk space, volume permissions and recent maintenance logs. A large
WAL alone doesn't indicate a failed operation. See [operations](operations.md)
before attempting recovery.

## Verify without publishing

Run each query in Logs with the same five-minute range. Zero matches are
normal; independently check ingestion with:

```sql
SELECT event, count(*) AS samples FROM "at_fire_sync"
WHERE service_name = 'at-fire-sync' GROUP BY event
```

Expect a `sqlite` sample roughly every minute. Missing logs can suppress all
three alerts; check local `export_failed` events if samples stop. Check alert
history for successful scheduled evaluations one minute apart. Avoid **Test**
and **Trigger** during read-only verification.

When rotating the publisher token, verify write-only access and update the
destination before revoking the old token. These checks do not test delivery.
