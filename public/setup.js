for (const time of document.querySelectorAll('.af-client time')) {
  time.textContent = new Date(time.dateTime).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

for (const cancel of document.querySelectorAll('.af-client [data-cancel]')) {
  cancel.addEventListener('click', (event) => {
    event.preventDefault()
    const details = cancel.closest('details')
    cancel.closest('form').reset()
    details.open = false
    details.querySelector('summary').focus()
  })
}

const wizard = document.querySelector('.af-setup[data-wizard]')
if (wizard) {
  const desktop = wizard.querySelector('[data-desktop]')
  const ios = wizard.querySelector('#ios')
  const devices = wizard.querySelectorAll('.af-devices a')
  const steps = [...desktop.querySelectorAll('section')]
  const links = wizard.querySelectorAll('nav a')
  function showStep(focus) {
    if (focus && location.hash === '#main') return
    const mobile = location.hash === '#ios'
    desktop.hidden = mobile
    ios.hidden = !mobile
    for (const device of devices) {
      if ((device.hash === '#ios') === mobile) device.setAttribute('aria-current', 'page')
      else device.removeAttribute('aria-current')
    }
    const current = mobile
      ? ios
      : steps.find((step) => step.id === location.hash.slice(1)) || steps[0]
    steps.forEach((step, i) => {
      step.hidden = step !== current
      if (step === current) links[i].setAttribute('aria-current', 'step')
      else links[i].removeAttribute('aria-current')
    })
    if (focus) {
      current.focus({ preventScroll: true })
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
