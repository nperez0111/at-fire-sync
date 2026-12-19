/** @jsxImportSource hono/jsx/dom */
import { useMemo } from 'hono/jsx/dom'
import { Command, Icon } from './library-icons.jsx'
import { BookmarkOrbit } from './library-art.jsx'
import { Tree, Tabs, Trail, Rows } from './library/views.jsx'
import { Overlay } from './library/overlay.jsx'
import { visibleItems } from './library/navigation.js'
import { Zen } from './zen-view.jsx'

function Tools({ account, state, actions, lock }) {
  const live = state.folder === 'live'
  return (
    <div id="tools" hidden={!state.ready}>
      <a class="brand library-title" href="/" aria-label="AT Fire Sync">
        <img width="44" height="44" alt="" src={account.mark} />
        AT Fire Sync
      </a>
      <h1 class="sr-only">Bookmarks</h1>
      <div class="library-search" role="search">
        <Icon name="search" />
        <input
          id="find"
          type="search"
          placeholder={live ? 'Filter tabs' : state.compact ? 'Search' : 'Search titles and URLs'}
          aria-label={live ? 'Filter tabs in this space' : 'Search all bookmarks'}
          aria-controls="rows"
          aria-keyshortcuts="/"
          enterkeyhint="search"
          autocomplete="off"
          spellcheck="false"
          value={state.query ?? ''}
          onInput={(e) => actions.search(e.currentTarget.value)}
        />
        <kbd aria-hidden="true">/</kbd>
      </div>
      {!account.did ? (
        <small class="sample-note">Sample · Resets on reload</small>
      ) : (
        <>
          <Command
            id="refresh"
            title="Refresh"
            glyph="refresh"
            disabled={state.busy}
            onClick={() => actions.reload()}
          >
            Refresh
          </Command>
          <Command id="lock" title="Lock" glyph="lock" onClick={lock}>
            Lock
          </Command>
        </>
      )}
      <a
        class="library-account-link"
        href="/settings"
        aria-label="Account and devices"
        title="Account and devices"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 7 0 0 1 16 0" />
        </svg>
      </a>
    </div>
  )
}

export function Library({ account, state, actions, lock }) {
  const { items, folder, ready, overlay } = state
  const live = folder === 'live'
  const current = items?.get(folder)
  const query = state.query?.trim().toLowerCase() ?? ''
  const visible = useMemo(
    () => (ready && !live ? visibleItems(items, current, folder, query) : []),
    [items, current, folder, query, ready],
  )
  const canCreate = useMemo(
    () => !!items && !state.stale && [...items.values()].some((x) => x.kind === 'folder'),
    [items, state.stale],
  )
  const view = { state, actions, current, query, canCreate }
  return (
    <>
      <Tools account={account} state={state} actions={actions} lock={lock} />
      <p role="status" id="notice" class={state.copied ? 'copied' : state.feedback}>
        {state.copied || state.status}
        {state.draft && (
          <>
            {' '}
            <button onClick={() => actions.review(state.draft)}>Review draft</button>
          </>
        )}
      </p>
      <div id="shelves" hidden={!ready}>
        <div class="library-rail">
          <nav aria-label="Bookmark folders" id="folders" class="folder-tree">
            {ready && <Tree {...view} rail />}
          </nav>
          <BookmarkOrbit mark={account.mark} />
        </div>
        <div id="contents">
          <div class="bar">
            <div id="trail" tabindex="-1" aria-live="polite" aria-atomic="true">
              {ready && (live ? <h2>Live tabs</h2> : <Trail {...view} count={visible.length} />)}
            </div>
            <Command
              glyph="add"
              id="new"
              class="primary"
              hidden={!visible.length}
              disabled={state.busy || !canCreate}
              aria-expanded={String(overlay?.trigger?.id === 'new')}
              onClick={(e) => actions.popup(e.currentTarget, 'New', { create: true })}
            >
              New
            </Command>
          </div>
          <div id="rows">
            {ready && (live ? <Zen {...view} /> : <Rows {...view} visible={visible} />)}
          </div>
        </div>
        <nav id="library-tabs" aria-label="Bookmark views">
          {ready && <Tabs {...view} />}
        </nav>
      </div>
      <Overlay key={overlay?.key ?? 0} {...view} />
    </>
  )
}
