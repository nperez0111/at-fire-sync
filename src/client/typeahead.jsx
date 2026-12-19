/** @jsxImportSource hono/jsx/dom */
import '@substrate-system/actor-typeahead'
import { render, useEffect, useRef, useState } from 'hono/jsx/dom'
import { connectSearch } from './search.js'

function ActorPicker({ initial, focused, error }) {
  const picker = useRef(null)
  const field = useRef(null)
  const [message, setMessage] = useState('')
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    const input = field.current
    if (focused) input.focus({ preventScroll: true })

    const disconnect = connectSearch(input, setMessage)
    const events = new AbortController()
    const options = { signal: events.signal }
    input.form.addEventListener(
      'submit',
      (event) => {
        if (event.defaultPrevented) return
        setOpening(true)
      },
      options,
    )
    window.addEventListener('pageshow', () => setOpening(false), options)
    return () => {
      events.abort()
      disconnect()
    }
  }, [])

  function scrollActive(event) {
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(event.key)) {
      picker.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    }
  }

  return (
    <>
      <actor-typeahead
        ref={picker}
        host="https://public.api.bsky.app"
        rows="4"
        onKeyDown={scrollActive}
      >
        <input
          ref={field}
          name="handle"
          defaultValue={initial}
          aria-describedby={error}
          required
          id="handle"
          autocomplete="username"
          autocapitalize="off"
          spellcheck="false"
          maxLength={254}
          placeholder="alice.bsky.social"
          onKeyDown={(event) => {
            if (event.isComposing) event.stopPropagation()
          }}
        />
      </actor-typeahead>
      <p id="search-status" role="status" hidden={!message}>
        {message}
      </p>
      <button class="pill primary" disabled={opening} data-continue="">
        {opening ? (
          'Opening your provider…'
        ) : (
          <>
            Continue <span aria-hidden="true">→</span>
          </>
        )}
      </button>
    </>
  )
}

const root = document.getElementById('actor-picker')
if (root) {
  const fallback = root.querySelector('#handle')
  render(
    <ActorPicker
      initial={fallback.value}
      focused={document.activeElement === fallback}
      error={fallback.getAttribute('aria-describedby')}
    />,
    root,
  )
}
