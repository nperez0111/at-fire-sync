import { Devices, effect, Timestamp, type Device } from './devices.tsx'
import { asset } from './assets.ts'

type SyncStatus = {
  usage?: { bytes?: number; limit: number; manifest: number; manifestLimit: number }
  lastSuccess?: number
  lastFailure?: number
  error?: 'size' | 'authorization' | 'quota' | 'unavailable'
  bytes?: number
  collections?: Record<string, { count: number; bytes: number; modified: number }>
}

type Account = {
  welcome: boolean
  devices: Device[]
  name: string
  did: string
  change?: { name: string; disconnected: boolean }
  linked: boolean
  reconnect?: boolean
  clientsFirst: boolean
  status: SyncStatus
}

const numbers = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })

function size(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let unit = 0
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024
    unit++
  }
  return `${numbers.format(bytes)} ${units[unit]}`
}

function Storage({ status }: { status: SyncStatus }) {
  const entries = Object.entries(status.collections ?? {}).sort((a, b) => b[1].bytes - a[1].bytes)
  const records = entries.reduce((sum, [, row]) => sum + row.count, 0)
  const total = entries.reduce((sum, [, row]) => sum + row.bytes, 0)
  return (
    <section class="af-panel storage">
      <h2>Synced data</h2>
      <dl class="statistics">
        <div>
          <dt>Sync payload</dt>
          <dd>
            {status.bytes !== undefined
              ? size(status.bytes)
              : status.collections
                ? size(total)
                : '—'}
          </dd>
        </div>
        <div>
          <dt>Sync records</dt>
          <dd>{status.collections ? numbers.format(records) : '—'}</dd>
        </div>
        <div>
          <dt>Collections</dt>
          <dd>{status.collections ? entries.length : '—'}</dd>
        </div>
      </dl>
      {status.usage?.bytes !== undefined && (
        <details>
          <summary>Profile limits</summary>
          <p>
            Serialized data: {size(status.usage.bytes)} of {size(status.usage.limit)}. Manifest:{' '}
            {size(status.usage.manifest)} of {size(status.usage.manifestLimit)}. Your provider may
            set a separate storage quota.
          </p>
        </details>
      )}
      {entries.length ? (
        <>
          <table>
            <thead>
              <tr>
                <th>Collection</th>
                <th>Records</th>
                <th>Size</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(([key, row]) => (
                <tr>
                  <th scope="row">
                    <bdi>{key}</bdi>
                    <small>
                      Modified: <Timestamp seconds={row.modified} />
                    </small>
                  </th>
                  <td>{numbers.format(row.count)}</td>
                  <td>
                    {size(row.bytes)}
                    <progress
                      aria-label={`${key} share of payload`}
                      value={row.bytes}
                      max={total || 1}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Sizes count UTF-8 bytes in visible record payloads at the last successful sync, not
            total Space storage. Bars show each collection’s share. One record can hold several
            tabs.
          </p>
        </>
      ) : (
        <p>
          {status.collections
            ? 'No collections in the last snapshot.'
            : 'Usage will appear after Firefox syncs with your Space.'}
        </p>
      )}
    </section>
  )
}

function guidance(error: SyncStatus['error']) {
  switch (error) {
    case 'size':
      return 'Sync data exceeded a size limit. Try syncing fewer collections in Firefox.'
    case 'authorization':
      return 'Space access was denied. Sign in again and approve Firefox Space access at your AT provider.'
    case 'quota':
      return 'Your provider reported a quota limit. Check your storage allowance with your AT provider.'
    case 'unavailable':
      return 'Your Space was unavailable. Check your AT provider’s status and try again later.'
    default:
      return 'Check your network and your AT provider’s availability.'
  }
}

function Connection({ linked, status }: Pick<Account, 'linked' | 'status'>) {
  const { lastSuccess, lastFailure } = status
  const failed = !!status.error && !!lastFailure && lastFailure >= (lastSuccess ?? 0)
  return (
    <section class="af-panel connection">
      <h2>Connection</h2>
      <strong class={failed || !linked ? 'attention' : ''}>
        {!linked
          ? 'Sync not set up'
          : failed
            ? 'Last sync request failed'
            : lastSuccess
              ? 'Last sync request succeeded'
              : 'Waiting for first sync'}
      </strong>
      <p>{linked ? 'Firefox Space linked' : <a href="/setup">Set up Firefox Sync</a>}</p>
      <dl>
        <dt>Last successful request</dt>
        <dd>
          <Timestamp seconds={lastSuccess} />
        </dd>
        {!!lastFailure && (
          <>
            <dt>Last failed attempt</dt>
            <dd>
              <Timestamp seconds={lastFailure} />
            </dd>
          </>
        )}
      </dl>
      {failed && <p>{guidance(status.error)}</p>}
      {linked && (
        <p>
          Choose Sync Now in Firefox, then <a href="/settings">refresh this page</a> to see the
          latest result.
        </p>
      )}
    </section>
  )
}

export function dashboard({
  welcome,
  reconnect,
  name,
  did,
  change,
  devices,
  linked,
  status,
  clientsFirst,
}: Account) {
  const clients = <Devices devices={devices} linked={linked} />
  return String(
    <div class="af-setup af-account dashboard">
      {reconnect && (
        <section class="sheet" role="status">
          <h2>Sign in once to resume Sync</h2>
          <p>
            We added a check to make sure your Space still matches your recovery key. Sign in from
            Firefox on one device with your existing key. You don’t need to reset Sync.
          </p>
          <a href="/settings/recovery">Check your saved key</a>
        </section>
      )}
      {welcome && (
        <section class="orbit-welcome orbit-arrival" role="status">
          <div>
            <h2>You’re in orbit!</h2>
            <p>
              Firefox is syncing with your AT Protocol Space. You can close this tab and keep
              browsing.
            </p>
            <a href="/setup#add">Add another device →</a>
          </div>
          <img src={asset('flight.svg')} alt="" width="1000" height="454" />
        </section>
      )}
      <div class="af-row dashboard-heading">
        <div>
          <p class="af-kicker">Account & devices</p>
          <h1>
            <bdi>{name}</bdi>
          </h1>
        </div>
        <div class="af-row">
          <a class="af-small" href={clientsFirst ? '#overview' : '#devices'}>
            {clientsFirst ? 'Sync overview' : `Manage devices (${devices.length})`}
          </a>
          {linked && !welcome && (
            <a class="af-small" href="/setup#add">
              Add another device →
            </a>
          )}
        </div>
      </div>
      {change && (
        <p role="status">
          <bdi>{change.name}</bdi> {change.disconnected ? `disconnected. ${effect}` : 'renamed.'}
        </p>
      )}
      {clientsFirst && clients}
      <div id="overview">
        <Storage status={status} />
        <div class="account-info">
          <Connection linked={linked} status={status} />
          <section class="af-panel">
            <h2>Security</h2>
            <details>
              <summary>Account identifier</summary>
              <code>{did}</code>
            </details>
            <p>Use a passkey to unlock Sync. Keep your recovery key as a backup.</p>
            <p>
              <a href="/reset">Forgot your recovery key?</a>
            </p>
            {linked && (
              <p>
                <a href="/settings/recovery">Passkeys &amp; recovery</a>
              </p>
            )}
            <form method="post" action="/settings/logout">
              <button class="af-small">Sign out of this browser</button>
            </form>
            <p>Signing out here keeps Firefox devices connected.</p>
            <p>
              <a href="/settings/delete">Delete AT Fire Sync account</a>
            </p>
          </section>
        </div>
      </div>
      {!clientsFirst && clients}
    </div>,
  )
}
