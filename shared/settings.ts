export type Device = {
  id: string
  name?: string
  type?: string
  activity?: number
  authorized?: boolean
  pending?: boolean
}

export const syncErrors = [
  'size',
  'authorization',
  'quota',
  'rate',
  'unavailable',
  'format',
  'unknown',
] as const

export type SpaceIssue = 'missing' | 'uninitialized' | 'authorization' | 'unavailable' | 'format'

export type SyncStatus = {
  /** This page intentionally omitted the remote read. */
  summaryDeferred?: true
  /** Current Space read, independent of the last local Firefox request. */
  spaceIssue?: SpaceIssue
  lastSuccess?: number
  lastFailure?: number
  error?: (typeof syncErrors)[number]
  bytes?: number
  collections?: Record<string, { count: number; bytes: number; modified: number }>
}

export type WorkspaceData = {
  name: string
  did: string
  binding: string
  continuityBinding?: string
  keyId?: string
  trustBinding?: string
}

// Only forward identity fields to the shell. Page-specific data must never
// fall through to DOM attributes.
export function workspaceIdentity({
  did,
  name,
  binding,
  continuityBinding,
  keyId,
  trustBinding,
}: WorkspaceData): WorkspaceData {
  return { did, name, binding, continuityBinding, keyId, trustBinding }
}

export type AccountPageData = WorkspaceData & {
  linked: boolean
  status: Pick<SyncStatus, 'collections' | 'spaceIssue' | 'summaryDeferred'>
}

export type SettingsData = AccountPageData & {
  welcome: boolean
  devices: Device[]
  change?: { name: string; disconnected: boolean }
  status: SyncStatus
}

export type ResetData = {
  did: string
  csrf: string
  pending: boolean
  confirming: boolean
  originalBinding?: string
  erase?: boolean
}
