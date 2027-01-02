import { readFileSync } from 'node:fs'
import type { AuthStage, OAuthGrantType } from './validation.ts'
import type { RestoreMetrics } from '../oauth/restore.ts'
import { configureSync, getLogger, type LogRecord } from '@logtape/logtape'
import { getOpenTelemetrySink } from '@logtape/otel'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs'

export type DeviceOperation =
  | 'attached_clients'
  | 'update'
  | 'destroy'
  | 'poll'
  | 'list'
  | 'invoke'
  | 'notify'

export type SummaryStage =
  | 'session'
  | 'restore'
  | 'lock'
  | 'policy'
  | 'generation'
  | 'list'
  | 'owner'
  | 'head'
  | 'index'
  | 'guard'
  | 'sentinel'
export type SummaryReason =
  | 'missing'
  | 'authorization'
  | 'rate'
  | 'quota'
  | 'provider'
  | 'format'
  | 'invalid'
  | 'timeout'
  | 'reset'
  | 'changed'
  | 'incomplete'
  | 'ambiguous'
  | 'unavailable'
export type SummaryDiagnostic = {
  event: 'summary_failed'
  stage: SummaryStage
  reason: SummaryReason
  status: number
  calls: number
}

// Keep the event vocabulary closed. Never accept free-form URLs, errors or identifiers.
export type RemoteFailure = {
  remote_op: 'restore' | 'space' | 'generation' | 'head' | 'chunk' | 'record' | 'writes' | 'other'
  remote_failure:
    | 'restore'
    | 'fetch'
    | 'body'
    | 'oversize'
    | 'decode'
    | 'http'
    | 'timeout'
    | 'cancelled'
  remote_status?: number
  remote_write_error?: 'RecordNotFound' | 'RecordAlreadyExists' | 'InvalidRequest' | 'other'
  remote_network?: 'dns' | 'reset' | 'refused' | 'timeout' | 'unreachable'
  remote_ms: number
}

export type CommitVerification = {
  commit_failure?: RemoteFailure['remote_failure']
  commit_network?: RemoteFailure['remote_network']
  commit_status?: number
  commit_write_error?: RemoteFailure['remote_write_error']
  commit_ms?: number
  verify_outcome: 'recovered' | 'missing' | 'mismatch' | 'failed'
  verify_revision?: 'same_previous' | 'same_attempt' | 'other_attempt_version' | 'later' | 'other'
  verify_attempts: 1 | 2
  verify_ms: number
  verify_failure?: RemoteFailure['remote_failure']
  verify_network?: RemoteFailure['remote_network']
  verify_status?: number
}

export type SnapshotReads = {
  snapshot_policy_ms?: number
  snapshot_generation_ms?: number
  snapshot_head_ms?: number
}

type SpaceDiagnostics = Partial<RemoteFailure & CommitVerification> & RestoreMetrics & SnapshotReads
type Event =
  | SummaryDiagnostic
  | {
      event: 'dashboard'
      session_ms: number
      duration_ms: number
      restore_ms: number
      data_ms: number
      render_ms: number
    }
  | {
      event: 'request'
      area: 'storage' | 'account'
      route_group?:
        | 'sync_token'
        | 'oauth_token'
        | 'profile'
        | 'session'
        | 'device'
        | 'settings'
        | 'bookmarks'
        | 'other'
      account_init_ms?: number
      account_session_ms?: number
      account_body_ms?: number
      account_handler_ms?: number
      device_operation?: DeviceOperation
      grant_type?: OAuthGrantType
      rejection_stage?: AuthStage | 'other'
      status: number
      duration_ms: number
      reason?:
        | 'stale_session'
        | 'recovery_key_mismatch'
        | 'reset_in_progress'
        | 'missing_generation'
        | 'space_not_found'
        | 'unsupported_format'
        | 'missing_snapshot'
    }
  | (SpaceDiagnostics & {
      event: 'space'
      collection_busy?: true
      failure_stage?: 'restore' | 'snapshot' | 'execute' | 'diagnostics'
      operation: 'read' | 'write'
      workload:
        | 'metadata'
        | 'point'
        | 'scattered'
        | 'range'
        | 'restore'
        | 'mutation'
        | 'batch'
        | 'clear'
      chunk_gets: number
      cleanup_calls: number
      cleanup_incomplete: boolean
      provider_failure?: 'authorization' | 'quota' | 'rate' | 'unavailable'
      auth_ms: number
      diagnostics_ms: number
      queue_ms: number
      restore_ms: number
      snapshot_ms: number
      publish_ms: number
      publish_headers_ms: number
      publish_body_ms: number
      publish_fetches?: number
      publish_fetch_max_ms?: number
      publish_fetch_rejected?: number
      publish_fetch_non_2xx?: number
      publish_fetch_pending?: number
      publish_calls: number
      publish_creates: number
      publish_updates: number
      publish_deletes: number
      calls: number
      read_bytes: number
      written_bytes: number
      duration_ms: number
      status: number
    })
  | {
      event: 'sqlite'
      operations: number
      failures: number
      total_ms: number
      max_ms: number
      db_bytes: number
      wal_bytes: number
    }
  | {
      event: 'postgres'
      operations: number
      failures: number
      total_ms: number
      max_ms: number
      lock_pool_max_ms: number
      lock_pool_failures: number
      lock_peak: number
    }
  | {
      event:
        | 'diagnostics_failed'
        | 'export_failed'
        | 'sqlite_maintenance_failed'
        | 'postgres_maintenance_failed'
    }

const service = 'at-fire-sync'
function telemetry(url: string) {
  const headers: Record<string, string> = {}
  const file = process.env.OTEL_AUTH_FILE
  if (file)
    headers.authorization =
      'Basic ' + Buffer.from(readFileSync(file, 'utf8').trim()).toString('base64')
  if (process.env.OTEL_STREAM) headers['stream-name'] = process.env.OTEL_STREAM
  const exporter = new OTLPLogExporter({ url, headers, timeoutMillis: 4000 })
  const provider = new LoggerProvider({
    resource: resourceFromAttributes({ 'service.name': service }),
    processors: [
      new BatchLogRecordProcessor(
        {
          export(records, complete) {
            exporter.export(records, (result) => {
              if (result.code !== 0) log({ event: 'export_failed' })
              complete(result)
            })
          },
          forceFlush: () => exporter.forceFlush(),
          shutdown: () => exporter.shutdown(),
        },
        {
          maxQueueSize: 500,
          maxExportBatchSize: 100,
          scheduledDelayMillis: 5000,
        },
      ),
    ],
  })
  return getOpenTelemetrySink({ loggerProvider: provider })
}

// Vite can reload this module while the process-wide logger and its sinks survive.
const runtime = globalThis as typeof globalThis & { atFireSyncLogging?: boolean }
let otel: ReturnType<typeof telemetry> | undefined

// Only forward our typed payload, never ambient logger context or exception details.
function write(record: LogRecord) {
  const event = record.properties.payload as Event
  if (!event) return
  const entry = {
    timestamp: new Date(record.timestamp).toISOString(),
    level: record.level,
    service,
    ...event,
  }
  console.log(JSON.stringify(entry))
  if (event.event !== 'export_failed') otel?.({ ...record, properties: { ...event } })
}

if (process.env.NODE_ENV !== 'test' && !runtime.atFireSyncLogging) {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT
  if (endpoint) otel = telemetry(endpoint)
  configureSync({
    sinks: { events: write },
    loggers: [
      { category: service, sinks: ['events'], lowestLevel: 'info' },
      { category: ['logtape', 'meta'], sinks: [] },
    ],
  })
  runtime.atFireSyncLogging = true
}

const logger = getLogger(service)
export function log(event: Event) {
  if (process.env.NODE_ENV === 'test') return
  const level =
    event.event.endsWith('_failed') || ('status' in event && event.status >= 500)
      ? 'error'
      : (event.event === 'sqlite' || event.event === 'postgres') &&
          (event.failures ||
            event.max_ms >= 100 ||
            (event.event === 'sqlite' && event.wal_bytes >= 64 * 1024 * 1024))
        ? 'warning'
        : 'info'
  logger[level](event.event, { payload: event })
}
