<script setup lang="ts">
import LibraryZenEditor from './ZenEditor.vue'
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
  menu.addEventListener(
    'keydown',
    (event) => {
      const options = [...menu.querySelectorAll('button')]
      const index = options.indexOf(document.activeElement as HTMLButtonElement)
      const keys: Record<string, number> = {
        ArrowDown: (index + 1) % options.length,
        ArrowUp: (index + options.length - 1) % options.length,
        Home: 0,
        End: options.length - 1,
      }
      const next = keys[event.key]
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
    popover="manual"
    role="group"
    :aria-label="title"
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
    <template v-if="sheet"
      ><div class="sheet-heading">
        <h2 id="action-title">{{ title }}</h2>
        <LibraryCommand glyph="close" label="Close" @click="actions.close()" />
      </div>
      <nav v-if="type === 'folders'" class="folder-tree item-row-group"><LibraryTree /></nav>
      <LibraryCommands v-else :overlay="overlay"
    /></template>
    <template v-else>
      <h2 id="action-title"><LibraryIcon v-if="type === 'delete'" name="delete" />{{ title }}</h2>
      <LibraryEditor v-if="type === 'editor' || type === 'share'" :overlay="overlay" />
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
      <template v-else-if="type === 'delete' && item"
        ><p>
          {{
            tab
              ? `This closes “${item.label || item.url}” on synced devices.`
              : state.demo
                ? 'Remove this sample item?'
                : 'This removes it from Firefox on synced devices.'
          }}
        </p>
        <div class="editor-actions">
          <button type="button" autofocus @click="actions.close()">Cancel</button
          ><button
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
        </div></template
      >
    </template>
  </dialog>
</template>
