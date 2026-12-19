/** @jsxImportSource hono/jsx/dom */
import { useLayoutEffect, useRef } from 'hono/jsx/dom'
import { Command, Icon, IconButton } from '../library-icons.jsx'
import { Tree } from './views.jsx'
import { Editor, Share, ZenEditor, Buttons } from './editor.jsx'
import { webLink } from '../bookmark-links.ts'

function Commands({ state, actions, query }) {
  const { create, item, tab, parent: from, canEdit } = state.overlay
  const { go, editor, show, copy, reload } = actions
  if (create)
    return (
      <div class="commands">
        <Command glyph="all" onClick={() => editor('bookmark')}>
          Bookmark
        </Command>
        <Command glyph="folder" onClick={() => editor('folder')}>
          Folder
        </Command>
      </div>
    )
  if (tab)
    return (
      <div class="commands">
        {webLink(item.url) && (
          <Command glyph="copy" onClick={() => copy(item)}>
            Copy URL
          </Command>
        )}
        {canEdit && state.zen.destinations.some((d) => d.id !== from) && (
          <Command glyph="move" onClick={() => show('zen', 'Move tab', { item, from })}>
            Move tab…
          </Command>
        )}
        {canEdit && (
          <Command
            glyph="delete"
            class="danger"
            onClick={() => show('delete', 'Close tab?', { item, tab })}
          >
            Close tab…
          </Command>
        )}
      </div>
    )
  const { id, parentId, title, kind } = item
  const parent = state.items.get(parentId)
  const pos = parent?.children?.indexOf(id) ?? -1
  const here = state.folder === parentId && !query
  const primary = [],
    edits = [],
    order = [],
    danger = []
  if (kind === 'folder' && (state.folder !== id || query))
    primary.push(
      <Command glyph="folder" onClick={() => go(id)}>
        Open folder
      </Command>,
    )
  if (item.bookmarklet)
    primary.push(
      <Command glyph="code" onClick={() => show('copy', 'Bookmarklet code', { item })}>
        View code
      </Command>,
    )
  if (item.url)
    primary.push(
      <Command glyph="copy" onClick={() => copy(item)}>
        {item.bookmarklet ? 'Copy code' : 'Copy URL'}
      </Command>,
    )
  if (item.link)
    primary.push(
      <Command glyph="share" onClick={() => show('share', 'Share bookmark', { item })}>
        Share…
      </Command>,
    )
  if (pos >= 0 && !here)
    primary.push(
      <Command glyph="folder" onClick={() => go(parentId, id)}>
        Show in folder
      </Command>,
    )
  if (!state.busy && !state.stale) {
    if (state.hasZen && item.link)
      edits.push(
        <Command glyph="live" onClick={() => actions.sendToZen(item)}>
          Send to Zen…
        </Command>,
      )
    if (kind !== 'separator')
      edits.push(
        <Command glyph="edit" onClick={() => editor(kind, item)}>
          {item.link ? 'Edit' : 'Rename'}
        </Command>,
      )
    if (parent?.kind === 'folder') {
      edits.push(
        <Command glyph="move" onClick={() => editor(kind, item, true)}>
          Move to…
        </Command>,
      )
      for (const delta of [-1, 1])
        if (pos >= 0 && parent.children[pos + delta] && here)
          order.push(
            <Command
              glyph={delta < 0 ? 'up' : 'down'}
              onClick={() => reload({ type: 'move', id, parentId, position: pos + delta })}
            >
              {delta < 0 ? 'Move up' : 'Move down'}
            </Command>,
          )
      if (!item.children?.length)
        danger.push(
          <Command
            glyph="delete"
            class="danger"
            onClick={() => show('delete', `Delete ${title}?`, { item })}
          >
            Delete…
          </Command>,
        )
    }
  }
  return (
    <div class="commands">
      {[primary, edits, order, danger]
        .filter((group) => group.length)
        .map((group, i) => (
          <>
            {i > 0 && <hr />}
            {group}
          </>
        ))}
    </div>
  )
}

function openMenu(menu, trigger, close) {
  const controller = new AbortController()
  const { signal } = controller
  function position() {
    const rect = trigger.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > innerHeight) return close()
    const width = document.documentElement.clientWidth
    const left = Math.min(rect.right - menu.offsetWidth, width - menu.offsetWidth - 8)
    const below = rect.bottom + 4,
      bottomLimit = innerHeight - menu.offsetHeight - 8,
      above = rect.top - menu.offsetHeight - 4
    const top =
      below <= bottomLimit ? below : above >= 8 || rect.top > innerHeight / 2 ? above : bottomLimit
    menu.style.left = `${Math.max(8, left)}px`
    menu.style.top = `${Math.max(8, top)}px`
  }
  menu.showPopover({ source: trigger })
  position()
  menu.querySelector('button')?.focus({ preventScroll: true })
  addEventListener('resize', position, { signal })
  addEventListener('scroll', position, { signal })
  for (const type of ['pointerdown', 'focusin'])
    document.addEventListener(
      type,
      (event) => {
        if (!menu.contains(event.target) && !trigger.contains(event.target)) close()
      },
      { signal },
    )
  menu.addEventListener(
    'keydown',
    (event) => {
      const options = [...menu.querySelectorAll('button')]
      const index = options.indexOf(document.activeElement)
      const next = {
        ArrowDown: (index + 1) % options.length,
        ArrowUp: (index + options.length - 1) % options.length,
        Home: 0,
        End: options.length - 1,
      }[event.key]
      if (options[next]) {
        event.preventDefault()
        options[next].focus()
      } else if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault()
        close()
      }
    },
    { signal },
  )
  return () => {
    controller.abort()
    if (menu.matches(':popover-open')) menu.hidePopover()
  }
}
function openDialog(modal, overlay) {
  modal.showModal()
  modal.scrollTop = 0
  const { type, item, move, draft } = overlay
  if (type === 'folders')
    modal.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  if (type === 'copy' || (type === 'editor' && item && !move && !draft))
    modal.querySelector('input,textarea')?.select()
  // Mobile keyboards can shrink only the visual viewport, leaving 100dvh unchanged.
  const viewport = window.visualViewport
  function fit() {
    if (viewport.scale !== 1) return
    modal.style.setProperty('--editor-height', `${viewport.height}px`)
    modal.style.setProperty('--editor-top', `${viewport.offsetTop}px`)
  }
  if (viewport && type === 'editor') {
    fit()
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
  }
  return () => {
    viewport?.removeEventListener('resize', fit)
    viewport?.removeEventListener('scroll', fit)
    modal.close()
  }
}
function Content(view) {
  const { state, actions } = view
  const { type, title, item, tab } = state.overlay
  if (type === 'folders' || type === 'sheet')
    return (
      <>
        <div class="sheet-heading">
          <h2 id="action-title">{title}</h2>
          <IconButton glyph="close" label="Close" onClick={actions.close} />
        </div>
        {type === 'folders' ? (
          <nav class="folder-tree">
            <Tree {...view} />
          </nav>
        ) : (
          <Commands {...view} />
        )}
      </>
    )
  return (
    <>
      <h2 id="action-title">
        {type === 'delete' && <Icon name="delete" />}
        {title}
      </h2>
      {type === 'editor' && <Editor {...view} />}
      {type === 'share' && <Share {...view} />}
      {(type === 'zen' || type === 'saveTab') && <ZenEditor {...view} />}
      {type === 'copy' &&
        (item.bookmarklet ? (
          <>
            <textarea
              readonly
              spellcheck="false"
              autocomplete="off"
              aria-label="Bookmarklet code"
              value={item.url}
            />
            <Command glyph="copy" class="primary" onClick={() => actions.copy(item)}>
              Copy code
            </Command>
          </>
        ) : (
          <label>
            URL
            <input type="text" autocomplete="off" spellcheck="false" readonly value={item.url} />
          </label>
        ))}
      {type === 'delete' && (
        <>
          <p>
            {tab
              ? `This closes “${item.label || item.url}” on synced devices.`
              : state.demo
                ? 'Remove this sample item?'
                : 'This removes it from Firefox on synced devices.'}
          </p>
          <Buttons actions={actions}>
            <button
              type="button"
              class="danger"
              onClick={() =>
                tab
                  ? actions.saveZen({ type: 'close', id: item.id })
                  : actions.reload({ type: 'delete', id: item.id })
              }
            >
              {tab ? 'Close tab' : 'Delete'}
            </button>
          </Buttons>
        </>
      )}
      {['share', 'copy'].includes(type) && <button onClick={actions.close}>Cancel</button>}
    </>
  )
}
export function Overlay(view) {
  const {
    state: { overlay },
    actions,
  } = view
  const menu = useRef(null),
    modal = useRef(null)
  const type = overlay?.type
  const sheet = type === 'folders' || type === 'sheet'
  const editor = ['delete', 'editor', 'zen', 'saveTab'].includes(type)
  useLayoutEffect(() => {
    if (!overlay) return
    if (type === 'menu') return openMenu(menu.current, overlay.trigger, actions.close)
    return openDialog(modal.current, overlay)
  }, [])
  function backdrop(event) {
    if (event.target !== modal.current) return
    const rect = modal.current.getBoundingClientRect()
    if (
      event.clientY < rect.top ||
      event.clientY > rect.bottom ||
      event.clientX < rect.left ||
      event.clientX > rect.right
    )
      actions.close()
  }
  return (
    <>
      <div
        ref={menu}
        id="library-menu"
        popover="manual"
        role="group"
        aria-label={type === 'menu' ? overlay.title : undefined}
      >
        {type === 'menu' && <Commands {...view} />}
      </div>
      <dialog
        ref={modal}
        aria-labelledby="action-title"
        class={sheet ? 'action-sheet' : editor ? 'bookmark-editor' : ''}
        onCancel={(event) => {
          event.preventDefault()
          actions.close()
        }}
        onClick={backdrop}
      >
        {overlay && type !== 'menu' && <Content {...view} />}
      </dialog>
    </>
  )
}
