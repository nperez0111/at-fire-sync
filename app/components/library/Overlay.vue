<script setup lang="ts">
import LibraryZenEditor from './ZenEditor.vue'
import ShareUrl from '../ShareUrl.vue'
import { ref, onMounted, onBeforeUnmount } from 'vue'
import type { Overlay } from '../../../src/client/library/controller'
const { overlay } = defineProps<{ overlay: Overlay }>()
const { state, actions } = useLibrary()
const { type, title, item, tab } = overlay
const menu = ref<HTMLElement>()
const modal = ref<HTMLDialogElement>()
const sheet = type === 'folders' || type === 'sheet'
const editor = ['delete', 'editor', 'zen', 'saveTab'].includes(type)
let cleanup: (() => void) | undefined
onMounted(() => {
  cleanup =
    type === 'menu'
      ? openMenu(menu.value!, overlay.trigger!, actions.value.close)
      : openDialog(modal.value!, overlay)
})
onBeforeUnmount(() => {
  cleanup?.()
  // When replacing a popup with an editor, give the dialog a stable focus
  // return target instead of a command that is about to leave the DOM.
  if (state.value?.overlay && state.value.overlay.key !== overlay.key)
    overlay.trigger?.focus({ preventScroll: true })
})
function backdrop(event: MouseEvent) {
  if (!modal.value || event.target !== modal.value) return
  const rect = modal.value.getBoundingClientRect()
  if (
    event.clientY < rect.top ||
    event.clientY > rect.bottom ||
    event.clientX < rect.left ||
    event.clientX > rect.right
  )
    actions.value.close()
}
function openMenu(menu: HTMLElement, trigger: HTMLElement, close: () => void) {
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
  menu.showPopover()
  position()
  menu.querySelector('button')?.focus({ preventScroll: true })
  addEventListener('resize', position, { signal })
  addEventListener('scroll', position, { signal })
  for (const type of ['pointerdown', 'focusin'])
    document.addEventListener(
      type,
      (event) => {
        if (
          event.target instanceof Node &&
          !menu.contains(event.target) &&
          !trigger.contains(event.target)
        )
          close()
      },
      { signal },
    )
  return () => {
    controller.abort()
    if (menu.matches(':popover-open')) menu.hidePopover()
  }
}
function menuKeys(event: KeyboardEvent) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.preventDefault()
    return actions.value.close()
  }
  const options = [...menu.value!.querySelectorAll('button')]
  const index = options.indexOf(document.activeElement as HTMLButtonElement)
  const keys: Record<string, number> = {
    ArrowDown: (index + 1) % options.length,
    ArrowUp: (index + options.length - 1) % options.length,
    Home: 0,
    End: options.length - 1,
  }
  const next = options[keys[event.key]]
  if (!next) return
  event.preventDefault()
  next.focus()
}
function openDialog(modal: HTMLDialogElement, overlay: Overlay) {
  modal.showModal()
  modal.scrollTop = 0
  const { type, item, move, draft } = overlay
  if (type === 'folders')
    modal.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  if (type === 'copy' || (type === 'editor' && item && !move && !draft))
    modal.querySelector<HTMLInputElement | HTMLTextAreaElement>('input,textarea')?.select()
  // Mobile keyboards can shrink only the visual viewport, leaving 100dvh unchanged.
  const viewport = window.visualViewport
  function fit() {
    if (!viewport || viewport.scale !== 1) return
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
</script>
<template>
  <div
    v-if="type === 'menu'"
    ref="menu"
    id="library-menu"
    :class="{ 'zen-menu': tab }"
    popover="manual"
    role="group"
    :aria-label="title"
    @keydown="menuKeys"
  >
    <LibraryCommands :overlay="overlay" />
  </div>
  <dialog
    v-else
    ref="modal"
    aria-labelledby="action-title"
    :class="{ 'action-sheet': sheet, 'bookmark-editor': editor }"
    @cancel.prevent="actions.close()"
    @click="backdrop"
  >
    <template v-if="sheet">
      <div class="sheet-heading">
        <h2 id="action-title">{{ title }}</h2>
        <LibraryCommand glyph="close" label="Close" @click="actions.close()" />
      </div>
      <nav v-if="type === 'folders'" class="folder-tree item-row-group"><LibraryTree /></nav>
      <LibraryCommands v-else :overlay="overlay" />
    </template>
    <ShareUrl
      v-else-if="type === 'share' && item?.url"
      :url="item.url"
      :title="title"
      @close="actions.close()"
    />
    <template v-else>
      <h2 id="action-title"><LibraryIcon v-if="type === 'delete'" name="delete" />{{ title }}</h2>
      <LibraryEditor v-if="type === 'editor'" :overlay="overlay" />
      <LibraryZenEditor v-else-if="type === 'zen' || type === 'saveTab'" :overlay="overlay" />
      <template v-else-if="type === 'copy' && item">
        <template v-if="item.bookmarklet">
          <textarea
            readonly
            spellcheck="false"
            autocomplete="off"
            aria-label="Bookmarklet code"
            :value="item.url"
          /><LibraryCommand glyph="copy" class="primary" @click="actions.copy(item)"
            >Copy code</LibraryCommand
          ></template
        >
        <label v-else
          >URL<input type="text" autocomplete="off" spellcheck="false" readonly :value="item.url"
        /></label>
        <button @click="actions.close()">Cancel</button>
      </template>
      <template v-else-if="type === 'delete' && item">
        <p>
          {{
            tab
              ? `This closes “${item.label || item.url}” on synced devices.`
              : state.demo
                ? 'Remove this sample item?'
                : 'This removes it from Firefox on synced devices.'
          }}
        </p>
        <LibraryEditorActions destructive>
          <button
            type="button"
            class="danger"
            @click="
              tab
                ? actions.saveZen({ type: 'close', id: item.id })
                : actions.reload({ type: 'delete', id: item.id })
            "
          >
            {{ tab ? 'Close tab' : 'Delete' }}
          </button>
        </LibraryEditorActions>
      </template>
    </template>
  </dialog>
</template>
<style scoped>
#library .sheet-heading {
  display: flex;
  align-items: center;
  gap: 12px;
}
#library .sheet-heading h2 {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
@media (prefers-reduced-motion: no-preference) {
  #library dialog[open],
  #library #library-menu:popover-open {
    animation: library-enter 135ms ease-out;
  }
}
@keyframes library-enter {
  from {
    opacity: 0;
    transform: translateY(5px);
  }
}
#library dialog,
#library #library-menu {
  color: var(--ink);
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 18px;
  overflow-wrap: anywhere;
  box-shadow:
    0 12px 36px #07133921,
    0 2px 8px #0713390d;
  overscroll-behavior: contain;
}
#library dialog {
  width: min(92%, 460px);
  padding: clamp(18px, 4vw, 28px);
  max-height: calc(100dvh - 32px);
  overflow: auto;
}
#library dialog[open] {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
#library dialog::backdrop {
  background: light-dark(#0d133869, #05081a9e);
  backdrop-filter: blur(2px);
}
#library dialog h2 {
  font-size: 1.4rem;
  letter-spacing: -0.03em;
  line-height: 1.2;
  margin-bottom: 4px;
}
#library dialog :deep(:is(.primary, button.danger)) {
  justify-content: center;
  margin-top: 4px;
}
#library dialog > button:last-child {
  color: var(--muted);
}
#library dialog :deep(:is(input, select)[aria-invalid='true']) {
  border-color: var(--error);
}
#library dialog textarea {
  width: 100%;
  height: min(32vh, 16rem);
  resize: none;
  overflow: auto;
  overflow-wrap: anywhere;
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 12px;
  font: 14px/1.5 monospace;
}
#library #library-menu {
  position: fixed;
  inset: auto;
  margin: 0;
  width: 224px;
  padding: 6px;
  border-radius: 14px;
  max-height: calc(100dvh - 16px);
  overflow: auto;
}
#library #library-menu.zen-menu {
  width: min(292px, calc(100vw - 16px));
}
@media (max-width: 780px) {
  #library dialog.action-sheet[open] {
    width: 100%;
    max-width: 100%;
    max-height: 80vh;
    max-height: 80dvh;
    margin: auto 0 0;
    border-radius: 20px 20px 0 0;
    padding: 0 10px calc(12px + env(safe-area-inset-bottom));
    display: block;
    scroll-padding-top: calc(20dvh + 28px);
  }
  #library .sheet-heading {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--paper);
    padding: 8px 0 8px 12px;
    justify-content: space-between;
    border-bottom: 1px solid var(--line);
    margin-bottom: 6px;
  }
  #library .sheet-heading h2 {
    font-size: 18px;
    letter-spacing: -0.02em;
    padding-block: 4px;
    white-space: normal;
    max-height: 20dvh;
    overflow: auto;
  }
  #library dialog.action-sheet :deep(button) {
    min-height: 48px;
    font-size: 16px;
  }
}
#library dialog.bookmark-editor[open] {
  --gutter: clamp(16px, 4vw, 22px);
  --focus: var(--accent);
  width: min(440px, calc(100% - 24px));
  max-height: calc(var(--editor-height, 100dvh) - 24px);
  top: var(--editor-top, 0px);
  bottom: calc(100dvh - var(--editor-height, 100dvh) - var(--editor-top, 0px));
  margin: auto;
  padding: var(--gutter) var(--gutter) 0;
  gap: 14px;
  scroll-padding-block: 12px 80px;
  border-radius: 16px;
  box-shadow:
    0 16px 56px #10101630,
    0 4px 12px #10101618;
  font: 400 15px/1.45 var(--sans);
}

#library dialog.bookmark-editor::backdrop {
  background: light-dark(#17181f60, #08080bb0);
  backdrop-filter: blur(3px);
}

#library .bookmark-editor h2 {
  margin: 0;
  font: 650 18px/1.3 var(--sans);
  letter-spacing: -0.02em;
}

#library .bookmark-editor h2 svg {
  margin-right: 8px;
  vertical-align: -3px;
  color: var(--error);
}

#library .bookmark-editor :deep(label),
#library dialog.bookmark-editor :deep(button) {
  font-size: 14px;
  font-weight: 580;
}

#library .bookmark-editor :deep(:is(input, select)) {
  min-height: 44px;
  margin-top: 5px;
  padding: 9px 11px;
  border-radius: 9px;
  font-size: 15px;
  background: var(--field);
}

#library .bookmark-editor :deep(:is(input, select):focus) {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
  outline: 2px solid transparent;
}

@media (max-width: 780px), (pointer: coarse) {
  #library dialog.bookmark-editor[open] {
    gap: 10px;
    padding-top: 14px;
  }

  /* Avoid automatic zoom on focus. */
  #library .bookmark-editor :deep(:is(input, select)) {
    font-size: 16px;
  }
}
</style>
