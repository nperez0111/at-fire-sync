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
  const label = save.textContent
  const actions = form.closest('.af-controls').querySelectorAll('summary, [data-cancel]')
  function setSaving(saving) {
    save.disabled = input.readOnly = saving
    save.textContent = saving ? 'Saving…' : label
    for (const action of actions) {
      if (saving) action.setAttribute('aria-disabled', 'true')
      else action.removeAttribute('aria-disabled')
    }
  }
  form.addEventListener('reset', () => {
    error.textContent = ''
    reauth.hidden = true
  })
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (save.disabled) return
    error.textContent = ''
    reauth.hidden = true
    setSaving(true)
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
      setSaving(false)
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
    else if (!confirm.open) confirm.querySelector('summary').focus()
  })
  confirm.addEventListener('toggle', () => {
    if (confirm.open) confirm.querySelector('[data-cancel]').focus()
  })
  function close(event) {
    const active = controls.querySelector(':scope > details[open]')
    if (!active) return
    event.preventDefault()
    if (active.querySelector('button:disabled')) return
    active.querySelector('form').reset()
    confirm.open = false
    active.open = false
    active.querySelector('summary').focus()
  }
  controls.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close(event)
  })
  controls.addEventListener('click', (event) => {
    if (event.target.closest('summary[aria-disabled="true"]')) event.preventDefault()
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
  const href = preferred === '#configure' ? '/setup#configure' : '/setup/' + preferred.slice(1)
  const link = document.querySelector(`.platforms a[href="${href}"]`)
  if (link) {
    start.href = link.href
    start.querySelector('strong').textContent =
      link.hash === '#configure' ? 'Set up Firefox' : `Set up Firefox on ${link.textContent.trim()}`
  }
}

const wizard = document.querySelector('.af-setup[data-wizard]')
if (wizard) {
  const guides = wizard.querySelectorAll('[data-guide]')
  const devices = wizard.querySelectorAll('.af-devices a')
  const steps = [...wizard.querySelectorAll('section.af-panel')]
  const links = wizard.querySelectorAll('nav a')
  function showStep(focus) {
    if (focus && location.hash === '#main') return
    const route = location.pathname.split('/')[2]
    const hash = location.hash || (route ? '#' + route : preferred)
    const help = hash === '#profile-limit' && document.getElementById('profile-limit')
    const current =
      steps.find((step) => step.id === (help ? 'signin' : hash.slice(1))) ||
      wizard.querySelector(preferred)
    const selected = current.closest('[data-guide]')
    const id = selected.dataset.guide
    const platform = { ios: 'iOS', android: 'Android' }[id]
    const title = platform ? `Set up Firefox Sync on ${platform}` : 'Set up Firefox Sync'
    wizard.querySelector('h1').textContent = title
    document.title = title + ' | AT Fire Sync'
    // Share previews only see the path. Keep the fragment for step navigation.
    const path = platform ? '/setup/' + id : '/setup'
    if (location.hash && location.pathname !== path) {
      history.replaceState(null, '', path + location.search + location.hash)
    }
    for (const guide of guides) guide.hidden = guide !== selected
    for (const device of devices) {
      if (device.hash === '#' + selected.dataset.guide) device.setAttribute('aria-current', 'page')
      else device.removeAttribute('aria-current')
    }
    for (const step of steps) step.hidden = step !== current
    for (const link of links) {
      if (link.hash === '#' + current.id) link.setAttribute('aria-current', 'step')
      else link.removeAttribute('aria-current')
    }
    if (help) {
      help.open = true
      help.querySelector('summary').focus({ preventScroll: true })
      help.scrollIntoView({ block: 'start' })
    } else if (focus) {
      current.focus({ preventScroll: true })
      current.scrollIntoView({ block: 'start' })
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
