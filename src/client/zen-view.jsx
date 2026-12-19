/** @jsxImportSource hono/jsx/dom */
import { useLayoutEffect, useRef, useState } from 'hono/jsx/dom'
import { webLink } from './bookmark-links.ts'
import { IconButton } from './library-icons.jsx'

function Mark({ icon, fallback }) {
  const [failed, setFailed] = useState()
  return (
    <span class="zen-icon" aria-hidden="true">
      {icon.startsWith('data:image/') ? (
        failed === icon ? (
          fallback
        ) : (
          <img alt="" onError={() => setFailed(icon)} src={icon} />
        )
      ) : (
        icon || fallback
      )}
    </span>
  )
}
function Tab({ item, parent, state, actions, canCreate }) {
  const target = webLink(item.url)
  const label = item.label || item.url
  const canEdit = !state.busy && !state.zen.unreadable && !state.zen.protectedTabs.has(item.id)
  const body = (
    <>
      <Mark icon={item.icon} fallback={target?.hostname[0]?.toUpperCase() || '•'} />
      <span dir="auto">
        {label || 'Untitled tab'}
        <small>{target?.host || item.url}</small>
      </span>
    </>
  )
  return (
    <div class="zen-row">
      {target ? (
        <a
          class="zen-tab"
          title={item.url}
          href={target.href}
          rel="noopener noreferrer"
          target="_blank"
        >
          {body}
        </a>
      ) : (
        <div class="zen-tab" title={item.url}>
          {body}
        </div>
      )}
      {target && canCreate && !state.busy && (
        <IconButton
          glyph="all"
          label={`Bookmark ${label}`}
          title="Save to bookmarks"
          onClick={() => actions.show('saveTab', 'Save bookmark', { item, canEdit })}
        />
      )}
      {(canEdit || target) && (
        <IconButton
          glyph="more"
          label={`Actions for ${label}`}
          aria-expanded={String(state.overlay?.item === item && !!state.overlay.trigger)}
          onClick={(e) =>
            actions.popup(e.currentTarget, label, { item, tab: true, parent, canEdit })
          }
        />
      )}
    </div>
  )
}
function entries(rows, parent, query, view) {
  const result = []
  for (const row of rows) {
    const matches = !query || `${row.label} ${row.url}`.toLowerCase().includes(query)
    if (row.kind === 'folder') {
      const children = entries(row.entries, row.id, matches ? '' : query, view)
      if (!matches && !children.length) continue
      result.push(
        <details
          key={row.id}
          data-id={row.id}
          open={!!query || view.state.zenExpanded.has(row.id)}
          onToggle={(event) => {
            if (!query && event.currentTarget.isConnected)
              view.actions.expandZen(row.id, event.currentTarget.open)
          }}
        >
          <summary>{row.label || 'Folder'}</summary>
          {!!children.length && <div>{children}</div>}
        </details>,
      )
    } else if (matches) result.push(<Tab key={row.id} {...view} item={row} parent={parent} />)
  }
  return result
}
export function SpaceStatus({ state }) {
  const { loaded, total } = state.zenProgress ?? {}
  return (
    <div class="zen-progress" role="status">
      <span>
        {total
          ? `Opening spaces · ${loaded.toLocaleString()} of ${total.toLocaleString()} records`
          : 'Opening your Zen spaces…'}
      </span>
      <progress
        aria-label="Loading Zen spaces"
        max={total || undefined}
        value={total ? loaded : undefined}
      />
    </div>
  )
}
function Placeholders({ count }) {
  return Array.from({ length: count }, (_, i) => (
    <div key={i} class="zen-placeholder" aria-hidden="true" />
  ))
}
export function Zen(view) {
  const { state, actions, query } = view
  const { zen, zenId, zenError } = state
  const rail = useRef(null)
  const current = zen?.spaces.find((space) => space.id === zenId) ?? zen?.spaces[0]
  useLayoutEffect(() => {
    const selected = rail.current?.querySelector('[aria-pressed=true]')
    if (selected) rail.current.scrollLeft = selected.offsetLeft - rail.current.offsetLeft
  }, [current])
  if (zenError)
    return (
      <>
        <p>{zenError}</p>
        <button onClick={actions.loadSpaces}>Try again</button>
      </>
    )
  if (!zen)
    return (
      <div id="zen">
        <div class="zen-rail">
          <h3>Zen spaces</h3>
          <Placeholders count={2} />
        </div>
        <div class="zen-panel">
          <SpaceStatus state={state} />
          <Placeholders count={5} />
        </div>
      </div>
    )
  const warning = !!zen.unreadable && (
    <p>Some Zen records couldn’t be read. Refresh before editing tabs.</p>
  )
  if (!current)
    return (
      <>
        {warning}
        <p>No synced Zen spaces yet.</p>
      </>
    )
  // Section order applies only to the workspace. Folder children retain Zen's exact order.
  const groups = new Map([
    ['Essentials', []],
    ['Pinned', []],
    ['Tabs', []],
  ])
  for (const row of current.entries)
    groups.get(row.essential ? 'Essentials' : row.pinned ? 'Pinned' : 'Tabs').push(row)
  const sections = []
  for (const [name, rows] of groups) {
    const children = entries(rows, current.id, query, view)
    if (children.length) sections.push(<h3>{name}</h3>, <div>{children}</div>)
  }
  return (
    <>
      {warning}
      <div id="zen">
        <div class="zen-rail" ref={rail}>
          <h3>Zen spaces</h3>
          {zen.spaces.map((space) => (
            <button
              key={space.id}
              aria-pressed={String(space === current)}
              onClick={() => actions.selectSpace(space.id)}
            >
              <Mark icon={space.icon} fallback="◉" />
              <span>{space.label || 'Untitled space'}</span>
            </button>
          ))}
        </div>
        <div class="zen-panel">
          <h2>
            <Mark icon={current.icon} fallback="◉" />
            {current.label || 'Untitled space'}
          </h2>
          {sections.length ? (
            sections
          ) : (
            <p>
              {query
                ? 'No matching tabs in this space.'
                : 'No tabs here yet. Choose “Send to Zen” on a bookmark to pin it here.'}
            </p>
          )}
        </div>
      </div>
    </>
  )
}
