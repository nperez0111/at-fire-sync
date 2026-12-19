/** @jsxImportSource hono/jsx/dom */
import { render, useEffect, useRef, useState } from 'hono/jsx/dom'

function LocalTime({ iso }) {
  const date = new Date(iso)
  return (
    <time datetime={iso} title={date.toLocaleString()}>
      {date.toDateString() === new Date().toDateString()
        ? `today at ${date.toLocaleTimeString(undefined, { timeStyle: 'short' })}`
        : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  )
}

const icons = {
  pencil: 'M15 5l4 4M4 16l13-13a2.83 2.83 0 0 1 4 4L8 20l-5 1Z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  disconnect: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5',
}

function Icon({ icon }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={icon === 'more' ? 3.5 : 1.8}
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={icons[icon]} />
    </svg>
  )
}

function Actions({ label, close, saving }) {
  return (
    <div class="af-row">
      <button class="af-action" disabled={saving}>
        {saving ? 'Saving…' : label}
      </button>
      <a
        class="af-small"
        data-cancel=""
        href="/settings/clients"
        aria-disabled={saving ? 'true' : undefined}
        onClick={close}
      >
        Cancel
      </a>
    </div>
  )
}

function DeviceControls({ id, name, pending, effect }) {
  const rename = useRef(null)
  const input = useRef(null)
  const menu = useRef(null)
  const confirm = useRef(null)
  const inFlight = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [reauth, setReauth] = useState(false)

  useEffect(() => {
    function dismiss(event) {
      if (menu.current.open && !confirm.current.open && !menu.current.contains(event.target))
        menu.current.open = false
    }
    document.addEventListener('click', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('click', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [])

  function close(event) {
    event.preventDefault()
    if (inFlight.current) return
    const active = event.currentTarget.closest('.af-rename, .device-more')
    if (active === rename.current) {
      input.current.form.reset()
      setError('')
      setReauth(false)
    }
    confirm.current.open = false
    active.open = false
    active.querySelector('summary').focus()
  }

  function escape(event) {
    if (event.key === 'Escape' && event.currentTarget.open) close(event)
  }

  function guard(event) {
    if (inFlight.current) event.preventDefault()
  }

  async function save(event) {
    event.preventDefault()
    if (inFlight.current) return
    const form = event.currentTarget
    inFlight.current = true
    setSaving(true)
    setError('')
    setReauth(false)
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
      })
      if (response.status === 403) {
        setError('Sign in again in a new tab, then return here and click Save name.')
        setReauth(true)
      } else if (response.status === 400) {
        setError('Enter a name with 1 to 80 visible characters.')
        input.current.focus()
      } else if (response.status === 404) {
        setError('This device is no longer listed. Refresh the page to see your devices.')
      } else if (response.ok && (await response.json()).saved) {
        location.replace('/settings/clients')
      } else {
        throw Error()
      }
    } catch {
      setError('Couldn’t confirm the new name. Check your connection and try again.')
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  function toggleMenu() {
    if (!menu.current.open) confirm.current.open = false
    else if (!confirm.current.open) confirm.current.querySelector('summary').focus()
  }

  const disabled = saving ? 'true' : undefined
  return (
    <>
      {!pending && (
        <details
          class="af-rename"
          name={`edit-${id}`}
          ref={rename}
          onKeyDown={escape}
          onToggle={() => {
            if (rename.current.open) input.current.select()
          }}
        >
          <summary
            title="Rename device"
            aria-label={`Rename ${name}`}
            aria-disabled={disabled}
            onClick={guard}
          >
            <Icon icon="pencil" />
          </summary>
          <form action="/settings/rename" method="post" onSubmit={save}>
            <input type="hidden" name="id" value={id} />
            <label>
              Device name
              <input
                ref={input}
                name="name"
                maxlength={80}
                required
                value={name}
                readonly={saving}
              />
            </label>
            <Actions label="Save name" saving={saving} close={close} />
            <div role="alert">
              <span data-rename-error="">{error}</span>{' '}
              <a
                href="/settings/clients"
                target="_blank"
                rel="noopener"
                data-reauth=""
                hidden={!reauth}
              >
                Sign in again ↗
              </a>
            </div>
          </form>
        </details>
      )}
      <details
        class="device-more"
        name={`edit-${id}`}
        ref={menu}
        onKeyDown={escape}
        onToggle={toggleMenu}
      >
        <summary
          title="Device options"
          aria-label={`More options for ${name}`}
          aria-disabled={disabled}
          onClick={guard}
        >
          <Icon icon="more" />
        </summary>
        <details
          class="af-disconnect"
          ref={confirm}
          onToggle={() => {
            if (confirm.current.open) confirm.current.querySelector('[data-cancel]').focus()
          }}
        >
          <summary aria-label={`Disconnect ${name}`}>
            <Icon icon="disconnect" />
            Disconnect…
          </summary>
          <form action="/settings/disconnect" method="post">
            <input type="hidden" name="id" value={id} />
            <strong>
              Disconnect <bdi>{name}</bdi>?
            </strong>
            <p>{effect} Local data and your Space won’t be erased.</p>
            <Actions label="Disconnect" close={close} />
          </form>
        </details>
      </details>
    </>
  )
}

for (const root of document.querySelectorAll('[data-local-time]')) {
  render(<LocalTime iso={root.dataset.localTime} />, root)
}

for (const root of document.querySelectorAll('[data-device-id]')) {
  const { deviceId, name, pending, effect } = root.dataset
  render(
    <DeviceControls id={deviceId} name={name} pending={pending === 'true'} effect={effect} />,
    root,
  )
}
