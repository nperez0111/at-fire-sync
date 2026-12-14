for (const time of document.querySelectorAll('.af-client time')) {
  const date = new Date(time.dateTime)
  time.title = date.toLocaleString()
  time.textContent =
    date.toDateString() === new Date().toDateString()
      ? `today at ${date.toLocaleTimeString(undefined, { timeStyle: 'short' })}`
      : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

for (const form of document.querySelectorAll('form[action="/settings/rename"]')) {
  const error = form.querySelector('[data-rename-error]')
  const reauth = form.querySelector('[data-reauth]')
  const save = form.querySelector('button')
  const input = form.elements.namedItem('name')
  form.addEventListener('reset', () => {
    error.textContent = ''
    reauth.hidden = true
  })
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (save.disabled) return
    error.textContent = ''
    reauth.hidden = true
    save.disabled = input.readOnly = true
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
      })
      if (response.status === 403) {
        error.textContent = 'Sign in again in a new tab, then return here and click Save name.'
        reauth.hidden = false
      } else if (response.status === 400) {
        error.textContent = 'Enter a name with 1 to 80 visible characters.'
        input.focus()
      } else if (response.status === 404) {
        error.textContent = 'This device is no longer listed. Refresh the page to see your devices.'
      } else if (response.ok && (await response.json()).saved) {
        location.replace('/settings/clients')
      } else {
        throw Error()
      }
    } catch {
      error.textContent = 'Couldn’t confirm the new name. Check your connection and try again.'
    } finally {
      save.disabled = input.readOnly = false
    }
  })
}

for (const controls of document.querySelectorAll('.af-controls')) {
  const menu = controls.querySelector('.device-more')
  const confirm = controls.querySelector('.af-disconnect')
  const rename = controls.querySelector('.af-rename')
  rename?.addEventListener('toggle', () => {
    if (rename.open) rename.querySelector('input[name=name]').select()
  })
  menu.addEventListener('toggle', () => {
    if (!menu.open) confirm.open = false
    else if (!confirm.open) confirm.querySelector('summary').focus({ preventScroll: true })
  })
  confirm.addEventListener('toggle', () => {
    if (confirm.open) confirm.querySelector('[data-cancel]').focus()
  })
  function close(event) {
    const active = controls.querySelector(':scope > details[open]')
    if (!active) return
    event.preventDefault()
    active.querySelector('form').reset()
    confirm.open = false
    active.open = false
    active.querySelector('summary').focus()
  }
  controls.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close(event)
  })
  controls
    .querySelectorAll('[data-cancel]')
    .forEach((cancel) => cancel.addEventListener('click', close))
}

for (const type of ['click', 'focusin']) {
  document.addEventListener(type, (event) => {
    for (const menu of document.querySelectorAll('.device-more[open]')) {
      if (!menu.contains(event.target) && !menu.querySelector('.af-disconnect').open)
        menu.open = false
    }
  })
}

const { userAgent, maxTouchPoints } = navigator
const ios =
  /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
const preferred = ios ? '#ios' : /Android/.test(userAgent) ? '#android' : '#configure'
const start = document.querySelector('#start')
if (start) {
  const platforms = document.querySelectorAll('.platforms a')
  function choose(link) {
    for (const item of platforms) item.removeAttribute('aria-current')
    link.setAttribute('aria-current', 'true')
    start.href = link.href
    start.querySelector('strong').textContent =
      'Set up ' + (link.hash === '#configure' ? 'Firefox' : link.textContent)
  }
  for (const link of platforms) {
    if (link.hash === preferred) choose(link)
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      choose(link)
    })
  }
}

const wizard = document.querySelector('.af-setup[data-wizard]')
if (wizard) {
  const desktop = wizard.querySelector('[data-desktop]')
  const devices = wizard.querySelectorAll('.af-devices a')
  const steps = [...desktop.querySelectorAll('section')]
  const links = wizard.querySelectorAll('nav a')
  function showStep(focus) {
    if (focus && location.hash === '#main') return
    const hash = location.hash || preferred
    const selected = [...devices].find((device) => device.hash === hash) || devices[0]
    desktop.hidden = selected !== devices[0]
    for (const device of devices) {
      if (device === selected) device.setAttribute('aria-current', 'page')
      else device.removeAttribute('aria-current')
      if (device !== devices[0]) wizard.querySelector(device.hash).hidden = device !== selected
    }
    const current = desktop.hidden
      ? wizard.querySelector(selected.hash)
      : steps.find((step) => step.id === hash.slice(1)) || steps[0]
    if (current.id === 'android') current.open = true
    steps.forEach((step, i) => {
      step.hidden = step !== current
      if (step === current) links[i].setAttribute('aria-current', 'step')
      else links[i].removeAttribute('aria-current')
    })
    if (focus) {
      const target = current.id === 'android' ? current.querySelector('summary') : current
      target.focus({ preventScroll: true })
      wizard.scrollIntoView({ block: 'start' })
    }
  }
  showStep(false)
  addEventListener('hashchange', () => showStep(true))
}

for (const button of document.querySelectorAll('.af-setup [data-copy]')) {
  const field = document.getElementById(button.dataset.copy)
  const label = button.textContent
  let reset
  button.addEventListener('click', async () => {
    const value = 'value' in field ? field.value.trim() : field.textContent
    if (!value) {
      field.focus()
      return
    }
    try {
      await navigator.clipboard.writeText(value)
      button.textContent = 'Copied ✓'
    } catch {
      if (field.select) {
        field.focus()
        field.select()
      } else {
        getSelection().selectAllChildren(field)
      }
      button.textContent = 'Copy selected text'
    }
    clearTimeout(reset)
    reset = setTimeout(() => {
      button.textContent = label
    }, 2500)
  })
}

for (const button of document.querySelectorAll('.af-setup [data-reveal]')) {
  const field = document.getElementById(button.dataset.reveal)
  button.addEventListener('click', () => {
    field.type = field.type === 'password' ? 'text' : 'password'
    button.textContent = field.type === 'password' ? 'Show key' : 'Hide key'
  })
}
