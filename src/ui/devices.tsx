export type Device = {
  id: string
  name?: string
  type?: string
  activity?: number
  authorized?: boolean
  pending?: boolean
}

export const effect = 'New Sync requests from this device are blocked immediately.'

export function Timestamp({ seconds }: { seconds?: number }) {
  const date = new Date(Number(seconds) * 1000)
  if (!seconds || !Number.isFinite(date.getTime())) return <>Not recorded</>
  return <time datetime={date.toISOString()}>{date.toUTCString().slice(5, 25)} UTC</time>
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

function DeviceCard({ device }: { device: Device }) {
  const { id, authorized } = device
  const type = device.type === 'mobile' ? 'Phone' : device.type === 'tablet' ? 'Tablet' : 'Desktop'
  const name = typeof device.name === 'string' && device.name.trim() ? device.name : 'Firefox'
  return (
    <section class="af-panel af-client">
      <p class="af-kicker">
        {type} ·{' '}
        {authorized === undefined
          ? 'Session unknown'
          : authorized
            ? 'Authorized'
            : 'Session inactive'}
      </p>
      <h3>
        <bdi>{name}</bdi>
      </h3>
      <p class="af-updated">
        Last sync: <Timestamp seconds={device.activity} />
      </p>
      <div class="af-controls">
        {!device.pending && (
          <details name={`edit-${id}`}>
            <summary aria-label={`Rename ${name}`}>Rename</summary>
            <form action="/settings/rename" method="post">
              <input type="hidden" name="id" value={id} />
              <label>
                Device name
                <input name="name" maxlength={80} required value={name} />
              </label>
              <Actions label="Save name" />
              <div role="alert">
                <span data-rename-error=""></span>{' '}
                <a href="/settings/clients" target="_blank" rel="noopener" data-reauth="" hidden>
                  Sign in again ↗
                </a>
              </div>
            </form>
          </details>
        )}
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

export function Devices({ devices, linked }: { devices: Device[]; linked: boolean }) {
  return (
    <section id="devices">
      <div class="af-row">
        <h2>Devices · {devices.length}</h2>
        {linked ? (
          <a class="af-small" href="/pair">
            Pair a mobile device
          </a>
        ) : (
          <a class="af-small" href="/setup">
            Set up Sync
          </a>
        )}
      </div>
      {devices.length ? (
        <div class="device-grid">
          {devices.map((device) => (
            <DeviceCard device={device} />
          ))}
        </div>
      ) : (
        <p>No devices registered yet.</p>
      )}
    </section>
  )
}
