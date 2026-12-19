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
  return (
    <>
      <span data-local-time={date.toISOString()}></span>
      <noscript>{date.toUTCString().slice(5, 25)} UTC</noscript>
    </>
  )
}

const icons = {
  Phone: 'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2ZM11 18.5h2',
  Tablet: 'M6 2h12q2 0 2 2v16q0 2-2 2H6q-2 0-2-2V4q0-2 2-2ZM11 18.5h2',
  Desktop: 'M4 3.5h16q2 0 2 2V15q0 2-2 2H4q-2 0-2-2V5.5q0-2 2-2ZM12 17v4m-4 0h8',
  pair: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM17.5 14v7M14 17.5h7',
}

function Icon({ icon }: { icon: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={icons[icon]} />
    </svg>
  )
}

function DeviceRow({ device }: { device: Device }) {
  const { id, authorized } = device
  const type = device.type === 'mobile' ? 'Phone' : device.type === 'tablet' ? 'Tablet' : 'Desktop'
  const description = authorized ? `${type} · Authorized` : type
  const name = typeof device.name === 'string' && device.name.trim() ? device.name : 'Firefox'
  return (
    <section class="af-client">
      <div class="device-summary">
        <span class="device-icon" role="img" aria-label={description} title={description}>
          <Icon icon={type} />
        </span>
        <div>
          <h3>
            <bdi>{name}</bdi>
          </h3>
          <p class="af-updated">
            {authorized === undefined
              ? 'Session unknown · '
              : !authorized
                ? 'Session inactive · '
                : ''}
            {device.activity ? (
              <>
                Last sync <Timestamp seconds={device.activity} />
              </>
            ) : (
              'Waiting for first sync'
            )}
          </p>
        </div>
      </div>
      <div
        class="af-controls"
        data-device-id={id}
        data-name={name}
        data-pending={device.pending ? 'true' : undefined}
        data-effect={effect}
      ></div>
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
            <Icon icon="pair" /> Pair a phone
          </a>
        ) : (
          <a class="af-small" href="/setup">
            Set up Sync
          </a>
        )}
      </div>
      {devices.length ? (
        <div class="device-list">
          {devices.map((device) => (
            <DeviceRow device={device} />
          ))}
        </div>
      ) : (
        <p>No devices registered yet.</p>
      )}
    </section>
  )
}
