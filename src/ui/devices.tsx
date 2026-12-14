export type Device = { name?: string; type?: string; lastAccessTime?: number }
type Props = {
  devices: [string, Device][]
  name: string
  did: string
  change?: { name: string; disconnected: boolean }
  effect: string
  linked: boolean
}

function Actions({ label }: { label: string }) {
  return (
    <div class="af-row">
      <button class="af-action">{label}</button>
      <a class="af-small" data-cancel="" href="/settings/clients">
        Cancel
      </a>
    </div>
  )
}

function DeviceCard({ id, device, effect }: { id: string; device: Device; effect: string }) {
  const type = device.type === 'mobile' ? 'Phone' : device.type === 'tablet' ? 'Tablet' : 'Desktop'
  const name = typeof device.name === 'string' && device.name.trim() ? device.name : 'Firefox'
  const time = new Date(Number(device.lastAccessTime))
  return (
    <section class="af-panel af-client">
      <p class="af-kicker">{type}</p>
      <h3>
        <bdi>{name}</bdi>
      </h3>
      <p class="af-updated">
        {Number.isFinite(time.getTime()) ? (
          <>
            Updated <time datetime={time.toISOString()}>{time.toUTCString()}</time>
          </>
        ) : (
          'Update time unknown'
        )}
      </p>
      <div class="af-controls">
        <details name={`edit-${id}`}>
          <summary aria-label={`Rename ${name}`}>Rename</summary>
          <form action="/settings/rename" method="post">
            <input type="hidden" name="id" value={id} />
            <label>
              Device name
              <input name="name" maxlength={80} required value={name} />
            </label>
            <Actions label="Save name" />
          </form>
        </details>
        <details class="af-disconnect" name={`edit-${id}`}>
          <summary aria-label={`Disconnect ${name}`}>Disconnect</summary>
          <form action="/settings/disconnect" method="post">
            <input type="hidden" name="id" value={id} />
            <strong>
              Disconnect <bdi>{name}</bdi>?
            </strong>
            <p>{effect} Local data and your Space won’t be erased.</p>
            <Actions label="Confirm disconnect" />
          </form>
        </details>
      </div>
    </section>
  )
}

export function deviceList({ devices, name, did, change, effect, linked }: Props) {
  return String(
    <div class="af-setup af-account">
      <p class="af-kicker">AT Fire Sync / Account</p>
      <h1>
        <bdi>{name}</bdi>
      </h1>
      {change && (
        <p role="status">
          <bdi>{change.name}</bdi> {change.disconnected ? `disconnected. ${effect}` : 'renamed.'}
        </p>
      )}
      <div class="af-row">
        <strong>{linked ? 'Firefox Space linked' : 'Sync not set up'}</strong>
        {linked ? (
          <a class="af-small" href="/pair">
            Pair an iPhone
          </a>
        ) : (
          <a class="af-small" href="/setup">
            Set up Sync
          </a>
        )}
      </div>
      <details>
        <summary>Account identifier</summary>
        <code>{did}</code>
      </details>
      <h2>Devices · {devices.length}</h2>
      {devices.length ? (
        devices.map(([id, device]) => <DeviceCard id={id} device={device} effect={effect} />)
      ) : (
        <p>No devices registered yet.</p>
      )}
      <form method="post" action="/settings/logout">
        <button class="af-small">Sign out of this page</button>
      </form>
    </div>,
  )
}
