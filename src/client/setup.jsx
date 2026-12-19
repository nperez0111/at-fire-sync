/** @jsxImportSource hono/jsx/dom */
import { render, useLayoutEffect, useRef, useState } from 'hono/jsx/dom'

function Copy({ field }) {
  const [message, setMessage] = useState('')
  const reset = useRef()

  async function copy() {
    try {
      await navigator.clipboard.writeText(field.textContent)
      setMessage('Copied ✓')
    } catch {
      getSelection().selectAllChildren(field)
      setMessage('Copy selected text')
    }
    clearTimeout(reset.current)
    reset.current = setTimeout(() => setMessage(''), 2500)
  }

  return (
    <button
      type="button"
      class="af-small"
      data-copy={field.id}
      aria-describedby={field.id}
      aria-live="polite"
      onClick={copy}
    >
      {message || 'Copy'}
    </button>
  )
}

for (const root of document.querySelectorAll('[data-copy-target]')) {
  render(<Copy field={document.getElementById(root.dataset.copyTarget)} />, root)
}

// Keep every guide readable with scripting disabled. Fragment navigation selects
// a single step without replacing the server-rendered instructions or images.
const devices = {
  configure: 'Desktop',
  ios: 'iPhone / iPad',
  android: 'Android',
  add: 'Add a device',
}

function GuideNavigation({ guides, steps }) {
  const { userAgent, maxTouchPoints } = navigator
  const ios =
    /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  const preferred = ios ? 'ios' : /Android/.test(userAgent) ? 'android' : 'configure'
  const [{ id, focus }, navigate] = useState({
    id: location.hash.slice(1) || location.pathname.split('/')[2],
    focus: false,
  })
  const help = id === 'profile-limit' && document.getElementById(id)
  const current =
    steps.find((step) => step.id === (help ? 'signin' : id)) ||
    steps.find((step) => step.id === preferred)
  const selected = current.closest('[data-guide]')
  const guideId = selected.dataset.guide
  const platform = { ios: 'iOS', android: 'Android' }[guideId]
  const title = platform ? `Set up Firefox Sync on ${platform}` : 'Set up Firefox Sync'
  useLayoutEffect(() => {
    function change() {
      if (location.hash !== '#main')
        navigate({ id: location.hash.slice(1) || location.pathname.split('/')[2], focus: true })
    }
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  useLayoutEffect(() => {
    document.title = title + ' | AT Fire Sync'
    // Share previews only see the path. Keep the fragment for step navigation.
    const path = platform ? '/setup/' + guideId : '/setup'
    if (location.hash && location.pathname !== path) {
      history.replaceState(null, '', path + location.search + location.hash)
    }
    for (const guide of guides) guide.hidden = guide !== selected
    for (const step of steps) step.hidden = step !== current
    if (help) {
      help.open = true
      help.querySelector('summary').focus({ preventScroll: true })
      help.scrollIntoView({ block: 'start' })
    } else if (focus) {
      current.focus({ preventScroll: true })
      current.scrollIntoView({ block: 'start' })
    }
  }, [id, focus])
  return (
    <>
      <h1>{title}</h1>
      <div class="af-devices" role="group" aria-label="Choose your device">
        {Object.entries(devices).map(([key, label]) => (
          <a key={key} href={'#' + key} aria-current={key === guideId ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </div>
      {guideId !== 'add' && (
        <nav aria-label={`${devices[guideId]} setup steps`}>
          {steps
            .filter((step) => selected.contains(step))
            .map((step, index) => (
              <a
                key={step.id}
                href={'#' + step.id}
                aria-current={step === current ? 'step' : undefined}
              >
                <span>{index + 1}</span>
                {['Settings', 'Sign in', 'Check Sync'][index]}
              </a>
            ))}
        </nav>
      )}
    </>
  )
}

const wizard = document.querySelector('.af-setup[data-wizard]')
if (wizard)
  render(
    <GuideNavigation
      guides={wizard.querySelectorAll('[data-guide]')}
      steps={[...wizard.querySelectorAll('section.af-panel')]}
    />,
    document.getElementById('guide-navigation'),
  )
