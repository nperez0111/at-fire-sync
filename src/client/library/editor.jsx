/** @jsxImportSource hono/jsx/dom */
import { flushSync, useMemo, useRef, useState } from 'hono/jsx/dom'
import { destinations, handoff, webLink } from '../bookmark-links.ts'
import { IconButton } from '../library-icons.jsx'
import { path } from './navigation.js'
import { SpaceStatus } from '../zen-view.jsx'

const urlHint =
  'Enter a web address starting with https:// or http://, without a username or password.'
function useValidation() {
  const [error, setError] = useState()
  function invalid(field, message) {
    flushSync(() => setError({ name: field.name, message }))
    field.focus()
  }
  function attrs(name) {
    return error?.name === name
      ? { 'aria-invalid': 'true', 'aria-describedby': 'action-error' }
      : {}
  }
  function message(name) {
    return error?.name === name ? (
      <p class="danger" id="action-error" role="alert">
        {error.message}
      </p>
    ) : null
  }
  return { invalid, attrs, message, clear: () => setError(undefined) }
}
function Address({ label, value, validation, onInput, autofocus, field }) {
  return (
    <>
      <label>
        {label}
        <input
          ref={field}
          name="url"
          type="url"
          value={value ?? ''}
          required
          autocomplete="off"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          enterkeyhint="done"
          placeholder="https://example.com"
          autofocus={autofocus}
          {...validation.attrs('url')}
          onInput={(e) => {
            validation.clear()
            onInput?.(e.currentTarget.value)
          }}
        />
      </label>
      {validation.message('url')}
    </>
  )
}
export function Share({ state, actions }) {
  const field = useRef(null)
  const validation = useValidation()
  function share(name) {
    const url = field.current.value.trim()
    if (!webLink(url)) return validation.invalid(field.current, urlHint)
    window.open(handoff(name, url), '_blank', 'noopener,noreferrer,width=600,height=700')
    actions.close()
  }
  return (
    <>
      <Address
        label="URL to send"
        value={state.overlay.item.url}
        field={field}
        validation={validation}
      />
      <small>Only this URL goes to the service you choose. Finish sharing there.</small>
      {Object.keys(destinations).map((name) => (
        <button key={name} onClick={() => share(name)}>
          Continue to {name} ↗
        </button>
      ))}
    </>
  )
}
export function Buttons({ actions, children }) {
  return (
    <div class="editor-actions">
      <button type="button" autofocus={children.props.class === 'danger'} onClick={actions.close}>
        Cancel
      </button>
      {children}
    </div>
  )
}
function Destination({ state, moving, draft, validation }) {
  const { items, folder } = state
  const filter = useRef(null),
    picker = useRef(null)
  const label = (id) =>
    path(items, id)
      .map((f) => f.title)
      .join(' / ')
  const choices = useMemo(
    () =>
      [...items.values()]
        .filter(
          (x) =>
            x.kind === 'folder' &&
            (!moving || (x.id !== moving.parentId && !path(items, x.id).includes(moving))),
        )
        .map((x) => ({ id: x.id, text: label(x.id) }))
        .sort((a, b) => a.text.localeCompare(b.text)),
    [items, moving],
  )
  const [selected, select] = useState(
    draft?.parentId ??
      (moving
        ? ''
        : items.has(folder)
          ? folder
          : items.has('unfiled')
            ? 'unfiled'
            : choices[0]?.id),
  )
  const [finding, find] = useState(!!moving || !choices.length)
  const [value, setValue] = useState('')
  const query = value.trim().toLowerCase()
  const matches = choices.filter((x) => x.text.toLowerCase().includes(query))
  const prompt = matches.length
    ? 'Choose a folder'
    : query
      ? 'No matching folders'
      : 'No available folders'
  const destination = matches.some((x) => x.id === selected)
    ? selected
    : query && matches.length === 1
      ? matches[0].id
      : ''
  function keys(event) {
    if (event.isComposing) return
    if (event.key === 'Escape' && value) {
      event.preventDefault()
      setValue('')
      validation?.clear()
    } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault()
      picker.current.focus()
    }
  }
  const options = (
    <>
      <label>
        Folder
        <select
          ref={picker}
          required
          name="parentId"
          value={destination}
          {...validation?.attrs('parentId')}
          onChange={(event) => {
            select(event.currentTarget.value)
            validation?.clear()
          }}
        >
          <option value="">{prompt}</option>
          {matches.map((x) => (
            <option key={x.id} value={x.id}>
              {x.text}
            </option>
          ))}
        </select>
      </label>
      {validation?.message('parentId')}
    </>
  )
  return (
    <>
      {moving && <small>From: {label(moving.parentId)}</small>}
      <label hidden={!finding}>
        Find a folder
        <input
          ref={filter}
          name="filter"
          type="search"
          value={value}
          autocomplete="off"
          spellcheck="false"
          enterkeyhint="next"
          placeholder="Search by name or path"
          autofocus={!!moving && !draft}
          {...validation?.attrs('filter')}
          onInput={(e) => {
            setValue(e.currentTarget.value)
            validation?.clear()
          }}
          onKeyDown={keys}
        />
      </label>
      {validation?.message('filter')}
      {moving ? (
        options
      ) : (
        <div class="editor-destination">
          {options}
          <IconButton
            glyph="search"
            label="Find a folder"
            title="Find a folder"
            hidden={finding}
            onClick={() => {
              flushSync(() => find(true))
              filter.current.focus()
            }}
          />
        </div>
      )}
    </>
  )
}
export function Editor({ state, actions }) {
  const { kind, item, link, move, draft } = state.overlay
  const creating = link && !item
  const [hostname, setHostname] = useState('')
  const validation = useValidation()
  const missing = item && item !== state.items.get(item.id)
  const disabled = state.busy || state.stale || missing || !!draft?.unconfirmed
  const form = useRef(null)
  function snapshot() {
    const fields = form.current.elements
    return {
      kind,
      item,
      move,
      unconfirmed: draft?.unconfirmed,
      title: fields.namedItem('title')?.value,
      url: fields.url?.value,
      parentId: fields.parentId?.value,
    }
  }
  function submit(event) {
    event.preventDefault()
    if (disabled || !form.current?.isConnected) return
    const fields = form.current.elements
    const next = snapshot()
    const values = { title: next.title?.trim() }
    if (!move && link) {
      values.url = next.url.trim()
      const target = webLink(values.url)
      if (!target) return validation.invalid(fields.url, urlHint)
      if (!item && !values.title) values.title = target.hostname
    }
    if (!move && !values.title)
      return validation.invalid(
        fields.namedItem('title'),
        kind === 'folder' ? 'Enter a folder name.' : 'Enter a title.',
      )
    const { parentId } = next
    if (fields.parentId && !parentId) {
      if (fields.parentId.options.length === 1)
        return validation.invalid(fields.filter, 'No folders found. Try another folder name.')
      return validation.invalid(fields.parentId, 'Choose a destination folder.')
    }
    const change = move
      ? { type: 'move', id: item.id, parentId }
      : item
        ? { type: 'edit', id: item.id, fields: values }
        : { type: 'add', fields: values, parentId }
    void actions.reload(change, next)
  }
  const address = link && (
    <Address
      label="URL"
      value={draft?.url ?? item?.url}
      validation={validation}
      autofocus={creating && !draft}
      onInput={(value) => setHostname(webLink(value.trim())?.hostname)}
    />
  )
  return (
    <form ref={form} novalidate onSubmit={submit}>
      {draft && (
        <p tabindex="-1" autofocus>
          {missing
            ? 'This item is no longer available. Copy your changes before closing.'
            : state.status}
          {!missing && item && !state.stale && (
            <small>
              {' '}
              Current: {item.title}
              {item.link ? ` — ${item.url}` : ''}
            </small>
          )}
        </p>
      )}
      {!move && (
        <>
          {creating && address}
          <label>
            {creating ? 'Title (optional)' : 'Title'}
            <input
              type="text"
              name="title"
              value={draft?.title ?? item?.savedTitle ?? ''}
              autocomplete="off"
              spellcheck="false"
              enterkeyhint="done"
              required={!creating}
              placeholder={creating ? hostname || 'Uses the site name if blank' : undefined}
              autofocus={!creating && !draft}
              {...validation.attrs('title')}
              onInput={validation.clear}
            />
          </label>
          {validation.message('title')}
          {!creating && address}
        </>
      )}
      {(move || !item) && (
        <Destination state={state} moving={move && item} draft={draft} validation={validation} />
      )}
      {draft && state.stale && (
        <button type="button" onClick={() => actions.reload(undefined, snapshot())}>
          Refresh
        </button>
      )}
      <Buttons actions={actions}>
        <button class="primary" type="submit" disabled={disabled}>
          {move ? 'Move here' : 'Save'}
        </button>
      </Buttons>
    </form>
  )
}

export function ZenEditor({ state, actions }) {
  const { type, item, from, canEdit } = state.overlay
  const saving = type === 'saveTab',
    moving = from !== undefined
  const { zen, zenId, zenError } = state
  if (!saving && (!zen || zen.unreadable || !zen.destinations.length))
    return (
      <>
        {!zen && !zenError ? (
          <SpaceStatus state={state} />
        ) : (
          <p>{zenError || 'No writable spaces. Sync Zen and refresh.'}</p>
        )}
        <button onClick={actions.close}>Cancel</button>
      </>
    )
  function submit(e) {
    e.preventDefault()
    if (state.busy || !e.currentTarget.isConnected) return
    const fields = e.currentTarget.elements
    const parent = fields.parentId.value
    const remove = fields.namedItem('remove')?.checked
    if (saving)
      return actions.reload({
        type: 'add',
        parentId: parent,
        fields: { title: item.label || webLink(item.url).hostname, url: item.url },
        closeTab: remove ? item.id : undefined,
      })
    if (moving) return actions.saveZen({ type: 'move', id: item.id, parent })
    return actions.saveZen(
      { type: 'add', parent, title: item.title, url: item.url },
      remove ? item.id : undefined,
    )
  }
  const choices = saving ? [] : zen.destinations.filter((d) => d.id !== from)
  const selected = choices.some((d) => d.id === zenId) ? zenId : choices[0]?.id
  return (
    <form onSubmit={submit}>
      <p>{item.title || item.label || item.url}</p>
      {saving ? (
        <Destination state={state} />
      ) : (
        <label>
          Zen space or folder
          <select required name="parentId" value={selected}>
            {choices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {!moving && (!saving || canEdit) && (
        <label class="zen-remove">
          <input type="checkbox" name="remove" />
          {saving
            ? 'Close tab on synced devices after saving'
            : 'Remove bookmark from Firefox after pinning'}
        </label>
      )}
      <Buttons actions={actions}>
        <button type="submit" class="primary">
          {saving ? 'Save' : moving ? 'Move tab' : 'Pin tab'}
        </button>
      </Buttons>
    </form>
  )
}
