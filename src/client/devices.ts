import { SyncConflictError } from '../../packages/client/index.ts'
import { commitEncrypted } from '../../packages/client/batch.ts'
import { fitsEncryptedPayload } from '../../packages/client/crypto.ts'
import { parseInspectorJson } from '../../packages/client/inspector-json.ts'
import { openCollection } from './collections/access.ts'
import type { PreparedUnlock } from './library-unlock.ts'
import { deviceType, label } from './device-identity.ts'
import { readTabs, type SyncedTab } from './device-tabs.ts'

export class DeviceRefreshError extends Error {}
export class DeviceDeleteError extends Error {}
export type DeviceRecord = ReturnType<typeof describeDevice> & {
  id: string
  modified: number
  session?: { tabs: SyncedTab[]; hidden: number }
}

export function describeDevice(row: Record<string, unknown>) {
  const name = label(row.name)
  const type = deviceType(row.deviceType ?? row.type)
  // Several mobile clients only identify the browser in their default name.
  const app = label(row.application) || name.match(/^(Firefox|Fennec|Zen)(?: on |$)/i)?.[1]
  const browser = /^zen(?: browser)?$/i.test(app ?? '')
    ? 'Zen'
    : /^firefox$/i.test(app ?? '')
      ? 'Firefox'
      : /^fennec$/i.test(app ?? '')
        ? 'Fennec'
        : app || 'Unknown browser'
  const os = label(row.os)
  return {
    name,
    type,
    browser,
    version: label(row.version),
    os: os === 'Darwin' && type === 'Desktop' ? 'macOS' : os === 'WINNT' ? 'Windows' : os,
  }
}

export function validDeviceName(name: string) {
  return !!name && name === label(name)
}

export async function openDevices(
  prepared: PreparedUnlock,
  signal: AbortSignal,
  lock: (message: string) => void,
) {
  const { snapshot, keys } = await openCollection(
    prepared,
    'clients',
    signal,
    lock,
    'Sync Firefox first, then reopen Devices.',
  )
  const originals = new Map<string, Record<string, unknown>>()
  const devices: DeviceRecord[] = []
  let skipped = 0
  let cursor: string | undefined
  do {
    const page = await snapshot.page('clients', { cursor, limit: 25, signal })
    for (const row of page.items) {
      signal.throwIfAborted()
      try {
        const value = await keys.decrypt('clients', row, parseInspectorJson)
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
        const raw = value as Record<string, unknown>
        if (raw.id !== row.id) throw new Error()
        if (raw.deleted === true) continue
        const device = describeDevice(raw)
        if (!device.name || (raw.deleted !== undefined && raw.deleted !== false)) throw new Error()
        originals.set(row.id, raw)
        const modified = row.modified > 0 && row.modified <= 8.64e12 ? row.modified : 0
        devices.push({ ...device, id: row.id, modified })
      } catch {
        skipped++
      }
    }
    signal.throwIfAborted()
    cursor = page.next
  } while (cursor)

  const byId = new Map(devices.map((device) => [device.id, device]))
  async function loadTabs() {
    const { snapshot: tabs, keys: tabKeys } = await openCollection(
      prepared,
      { collection: 'tabs' },
      signal,
      lock,
      'Missing tab keys',
    )
    const active = new Set<string>()
    do {
      const page = await tabs.page('tabs', { cursor, limit: 25, signal })
      signal.throwIfAborted()
      for (const row of page.items) {
        const device = byId.get(row.id)
        if (!device) continue
        const value = await tabKeys.decrypt('tabs', row, parseInspectorJson).catch(() => undefined)
        signal.throwIfAborted()
        const session = readTabs(row.id, value)
        if (session === null) continue
        active.add(row.id)
        if (!session) {
          skipped++
          continue
        }
        const modified = row.modified > 0 && row.modified <= 8.64e12 ? row.modified : 0
        device.session = { tabs: session.tabs, hidden: session.hidden }
        device.modified = Math.max(device.modified, modified)
      }
      cursor = page.next
    } while (cursor)
    return async (id: string) => {
      if (!active.has(id)) {
        // A session may have appeared since the list was opened.
        await tabs.page('tabs', { limit: 1, signal })
        return false
      }
      // Check the client revision before the first of two collection-scoped writes.
      await snapshot.page('clients', { limit: 1, signal })
      const result = await commitEncrypted(tabs, tabKeys, 'tabs', [{ id, deleted: true }], {
        signal,
      })
      if (result.status === 'conflict') throw new SyncConflictError()
      if (result.status !== 'committed') throw new Error('Tab deletion unconfirmed')
      return true
    }
  }
  const removeTabs = await loadTabs().catch(() => {
    signal.throwIfAborted()
    return undefined
  })
  devices.sort((a, b) => b.modified - a.modified)

  async function commit(draft: { id: string; [key: string]: unknown }) {
    const result = await commitEncrypted(snapshot, keys, 'clients', [draft], { signal })
    signal.throwIfAborted()
    if (result.status === 'conflict') throw new SyncConflictError()
    if (result.status !== 'committed') throw new Error('Save unconfirmed')
    originals.clear()
  }

  return {
    devices,
    skipped,
    tabsUnavailable: !removeTabs,
    async remove(id: string) {
      signal.throwIfAborted()
      if (!originals.has(id)) throw new Error('Invalid device')
      if (!removeTabs) throw new Error('Tabs unavailable')
      const removed = await removeTabs(id)
      signal.throwIfAborted()
      try {
        await commit({ id, deleted: true })
      } catch (error) {
        signal.throwIfAborted()
        if (removed) throw new DeviceDeleteError()
        throw error
      }
    },
    async rename(id: string, name: string) {
      signal.throwIfAborted()
      const previous = originals.get(id)
      if (!previous || !validDeviceName(name) || name === label(previous.name))
        throw new Error('Invalid rename')
      const draft = { ...previous, id, name }
      if (!fitsEncryptedPayload(draft)) throw new Error('Device record too large')
      await commit(draft)
    },
  }
}
