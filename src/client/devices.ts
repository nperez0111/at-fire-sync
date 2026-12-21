import { fitsEncryptedPayload } from '../../packages/client/crypto.ts'
import { parseInspectorJson } from '../../packages/client/inspector-json.ts'
import { openCollection } from './collections/access.ts'
import { commitRecord, scanEditable } from './collections/edit.ts'
import { scanPages } from './collections/scan.ts'
import type { PreparedUnlock } from './library-unlock.ts'
import { deviceType, label } from './device-identity.ts'
import { readTabs, type SyncedTab } from './device-tabs.ts'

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

function modifiedTime(value: number) {
  return value > 0 && value <= 8.64e12 ? value : 0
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
  const editor = await scanEditable<DeviceRecord>(snapshot, keys, 'clients', signal, (row, raw) => {
    if (raw.id !== row.id) throw new Error()
    if (raw.deleted === true) return
    const device = describeDevice(raw)
    if (!device.name || (raw.deleted !== undefined && raw.deleted !== false)) throw new Error()
    return { ...device, id: row.id, modified: modifiedTime(row.modified) }
  })
  const { originals, records: devices, commit } = editor
  let skipped = editor.skipped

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
    for await (const items of scanPages(tabs, 'tabs', signal)) {
      for (const row of items) {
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
        device.session = { tabs: session.tabs, hidden: session.hidden }
        device.modified = Math.max(device.modified, modifiedTime(row.modified))
      }
    }
    return async (id: string) => {
      if (!active.has(id)) {
        // A session may have appeared since the list was opened.
        await tabs.page('tabs', { limit: 1, signal })
        return false
      }
      // Check the client revision before the first of two collection-scoped writes.
      await snapshot.page('clients', { limit: 1, signal })
      await commitRecord(
        tabs,
        tabKeys,
        'tabs',
        { id, deleted: true },
        signal,
        () => new Error('Tab deletion unconfirmed'),
      )
      return true
    }
  }
  const removeTabs = await loadTabs().catch(() => {
    signal.throwIfAborted()
    return undefined
  })
  devices.sort((a, b) => b.modified - a.modified)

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
