/** @jsxImportSource hono/jsx/dom */
import { Command, Icon, IconButton } from '../library-icons.jsx'
import { EmptyArt } from '../library-art.jsx'
import { roots, path } from './navigation.js'

export function Tabs({ state, actions, query, current }) {
  const selected =
    state.folder === 'live' ? 'live' : query ? null : current ? 'folder' : (state.folder ?? 'all')
  function tab(glyph, text, props) {
    return (
      <Command glyph={glyph} aria-current={selected === glyph ? 'page' : undefined} {...props}>
        {text}
      </Command>
    )
  }
  return (
    <>
      {tab('all', 'All', { onClick: () => actions.go() })}
      {tab('recent', 'Recent', { onClick: () => actions.go('recent') })}
      {tab('folder', 'Folders', {
        'aria-haspopup': 'dialog',
        'aria-expanded': String(state.overlay?.type === 'folders'),
        onClick: (e) => actions.show('folders', 'Folders', { trigger: e.currentTarget }),
      })}
      {state.hasZen && tab('live', 'Live tabs', { onClick: () => actions.go('live') })}
    </>
  )
}

export function Tree({ state, actions, query, rail }) {
  const { items, expanded, hiddenRoots } = state
  function tab(id, text, glyph, count) {
    return (
      <button
        type="button"
        title={text}
        aria-current={!query && state.folder === id ? 'page' : undefined}
        onClick={() => actions.go(id)}
      >
        <Icon name={glyph} />
        <span>{text}</span>
        {!!count && <span class="folder-size">{count}</span>}
      </button>
    )
  }
  const seen = new Set()
  const branches = []
  function branch(id, depth) {
    const f = items.get(id)
    if (f?.kind !== 'folder' || seen.has(id)) return
    seen.add(id)
    const children = f.children.filter((child) => items.get(child)?.kind === 'folder')
    const open = expanded.has(id)
    branches.push(
      <div key={id} class="branch" style={{ paddingInlineStart: `${Math.min(depth, 5) * 14}px` }}>
        {tab(id, f.title, roots.has(id) ? id : 'folder', f.children.length)}
        {!!children.length && (
          <IconButton
            glyph="next"
            label={`${open ? 'Collapse' : 'Expand'} ${f.title}`}
            aria-expanded={String(open)}
            onClick={() => actions.toggle(id)}
          />
        )}
      </div>,
    )
    if (open) for (const child of children) branch(child, depth + 1)
  }
  for (const id of roots.keys()) if (!hiddenRoots.has(id)) branch(id, 0)
  return (
    <>
      {tab(undefined, 'All bookmarks', 'all')}
      {tab('recent', 'Recently added', 'recent')}
      {rail && state.hasZen && tab('live', 'Live tabs', 'live')}
      <small>Firefox folders</small>
      {branches}
      {!!hiddenRoots.size && (
        <button
          class="restore-roots"
          onClick={(e) => {
            const tree = e.currentTarget.closest('nav')
            actions.restore()
            tree.querySelector('button').focus()
          }}
        >
          Show hidden folders ({hiddenRoots.size})
        </button>
      )}
    </>
  )
}

function More({ state, actions, item, heading }) {
  return (
    <IconButton
      glyph="more"
      class={heading ? '' : 'more'}
      label={heading ? 'Folder actions' : `Actions for ${item.title}`}
      title={heading ? 'Folder actions' : undefined}
      aria-expanded={String(state.overlay?.item === item && !!state.overlay.trigger)}
      onClick={(e) => actions.popup(e.currentTarget, item.title, { item })}
    />
  )
}
export function Trail({ state, actions, query, current, count }) {
  const heading = query
    ? 'Search results'
    : (current?.title ?? (state.folder === 'recent' ? 'Recently added' : 'All bookmarks'))
  const ancestors = path(state.items, state.folder).slice(0, -1)
  return (
    <>
      {!query && !!ancestors.length && (
        <span class="crumbs">
          {ancestors.map((f, i) => (
            <>
              {i > 0 && <Icon name="next" />}
              <button title={f.title} onClick={() => actions.go(f.id)}>
                {f.title}
              </button>
            </>
          ))}
        </span>
      )}
      <h2 title={heading}>{heading}</h2>
      {!!count && <small>{count}</small>}
      {!query && current && !roots.has(state.folder) && !state.busy && !state.stale && (
        <More state={state} actions={actions} item={current} heading />
      )}
    </>
  )
}
function Location({ item, state, actions }) {
  const parents = path(state.items, item.parentId)
  const parent = parents.at(-1)
  if (!parent) return null
  const title = parents.map((f) => f.title).join(' / ')
  return (
    <span class="crumbs">
      <Command
        glyph="folder"
        title={title}
        aria-label={`Show in ${title}`}
        onClick={() => actions.go(parent.id, item.id)}
      >
        {roots.has(parent.id) ? parent.title.replace(/ *Bookmarks */u, '') : parent.title}
      </Command>
    </span>
  )
}
function Row({ item, state, actions, current, query }) {
  const { id, kind, link, title } = item
  const folder = kind === 'folder'
  const pending = state.pending === id
  const reveal = state.reveal === id
  const classes = [
    'bookmark-row',
    pending && 'pending',
    state.recent === id && 'recent',
    folder && 'folder-row',
    reveal && 'revealed',
  ]
    .filter(Boolean)
    .join(' ')
  const glyph = folder
    ? 'folder'
    : item.bookmarklet
      ? 'code'
      : kind === 'separator'
        ? 'separator'
        : 'link'
  return (
    <div
      class={classes}
      aria-busy={pending ? 'true' : undefined}
      tabindex={reveal ? '-1' : undefined}
      onClick={(e) => {
        if (folder && !e.target.closest('button')) actions.go(id)
      }}
    >
      {!link && (
        <span class="badge" aria-hidden="true">
          <Icon name={glyph} />
        </span>
      )}
      <div class="bookmark-body">
        {folder ? (
          <button title={title} onClick={() => actions.go(id)}>
            {title}
          </button>
        ) : link ? (
          <a title={title} href={link.href} target="_blank" rel="noopener noreferrer">
            {title}
          </a>
        ) : (
          <span title={title}>{title}</span>
        )}
        <small>
          {folder ? (
            <span>
              {item.children.length} {item.children.length === 1 ? 'item' : 'items'}
            </span>
          ) : (
            item.detail && <span>{item.detail}</span>
          )}
          {(query || !current) && <Location item={item} state={state} actions={actions} />}
        </small>
      </div>
      {!roots.has(id) &&
        ((!state.busy && !state.stale) || kind !== 'separator' || query || !current) && (
          <More state={state} actions={actions} item={item} />
        )}
    </div>
  )
}
function Empty({ state, actions, query, current, canCreate }) {
  function explain(glyph, title, detail, buttons) {
    return (
      <>
        <EmptyArt glyph={glyph} />
        <h3>{title}</h3>
        <p>{detail}</p>
        {buttons && <div class="empty-actions">{buttons}</div>}
      </>
    )
  }
  if (query)
    return explain(
      'search',
      'No matches',
      'Try a different title or URL.',
      <button onClick={actions.clearSearch}>Clear search</button>,
    )
  if (state.folder === 'recent')
    return explain(
      'recent',
      'Nothing recent yet',
      'Bookmarks with a date added will appear here.',
      <button onClick={() => actions.go()}>All bookmarks</button>,
    )
  if (!canCreate)
    return explain(
      'refresh',
      state.stale ? 'Library incomplete' : 'Waiting for Firefox',
      state.stale
        ? 'Refresh to load the latest bookmarks.'
        : 'Turn on bookmark sync in Firefox, then refresh here.',
    )
  if (current?.children.length)
    return explain(
      'folder',
      'No items to display',
      'Check this folder in Firefox to see its contents.',
    )
  const builtIn = roots.has(state.folder)
  return (
    <>
      {explain(
        current ? 'folder' : 'all',
        current ? 'This folder is empty' : 'Save your first bookmark',
        builtIn
          ? 'This built-in Firefox folder can be hidden while it’s empty.'
          : current
            ? 'Save a link here to find it on your other devices.'
            : 'Add a link now or sync your bookmarks from Firefox.',
        <>
          <Command
            glyph="add"
            class="primary"
            disabled={state.busy}
            onClick={() => actions.editor('bookmark')}
          >
            Add bookmark
          </Command>
          <Command glyph="folder" disabled={state.busy} onClick={() => actions.editor('folder')}>
            New folder
          </Command>
        </>,
      )}
      {builtIn && (
        <button class="hide-root" onClick={() => actions.hide(current.id)}>
          Hide folder in this tab
        </button>
      )}
    </>
  )
}
export function Rows({ visible, ...view }) {
  if (!visible.length)
    return (
      <div class="empty">
        <Empty {...view} />
      </div>
    )
  return (
    <>
      {visible.slice(0, view.state.limit).map((item) => (
        <Row key={item.id} {...view} item={item} />
      ))}
      {visible.length > view.state.limit && (
        <button class="load-more" onClick={view.actions.more}>
          Show more
        </button>
      )}
    </>
  )
}
