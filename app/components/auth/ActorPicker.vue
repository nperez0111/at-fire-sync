<script setup lang="ts">
import { handleWithoutRecoveryKey } from '../../../shared/auth'
import { useHandleSearch } from './search'

defineProps<{ initial?: string; error?: string }>()
const field = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const { actors, message, count, search, clear } = useHandleSearch()
const active = ref(-1)
const opening = ref(false)

function close() {
  active.value = -1
  clear()
}
function focusOut(event: FocusEvent) {
  if (
    event.relatedTarget instanceof Node &&
    (event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    return
  close()
}
function edit(event: Event) {
  if ((event as InputEvent).isComposing) return
  active.value = -1
  search((event.target as HTMLInputElement).value)
}
function select(value: string) {
  if (!field.value) return
  field.value.value = value
  close()
  field.value.focus()
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  const last = actors.value.length - 1
  if (event.key === 'Escape') {
    if (last >= 0) event.preventDefault()
    close()
    return
  }
  if (last < 0) return
  const index = active.value
  switch (event.key) {
    case 'Enter':
      if (index >= 0) {
        event.preventDefault()
        select(actors.value[index].handle)
      }
      return
    case 'ArrowDown':
      active.value = Math.min(index + 1, last)
      break
    case 'ArrowUp':
      active.value = index < 0 ? last : index - 1
      break
    case 'PageDown':
      active.value = last
      break
    case 'PageUp':
      active.value = 0
      break
    default:
      return
  }
  event.preventDefault()
  void nextTick(() => list.value?.children[active.value]?.scrollIntoView({ block: 'nearest' }))
}

function restore() {
  opening.value = false
}
function submit(event: SubmitEvent) {
  close()
  if (!event.defaultPrevented) opening.value = true
}
onMounted(() => {
  field.value?.form?.addEventListener('submit', submit)
  window.addEventListener('pageshow', restore)
})
onBeforeUnmount(() => {
  field.value?.form?.removeEventListener('submit', submit)
  window.removeEventListener('pageshow', restore)
  clear()
})
</script>

<template>
  <div id="actor-picker">
    <div class="picker" @focusout="focusOut">
      <!-- Set only the default attribute. Preserve typing and autofill before hydration. -->
      <input
        :value.attr="initial"
        ref="field"
        id="handle"
        name="handle"
        role="combobox"
        aria-autocomplete="list"
        aria-controls="handle-options"
        :aria-expanded="actors.length > 0"
        :aria-activedescendant="active >= 0 ? `handle-${active}` : undefined"
        :aria-describedby="error"
        required
        :pattern="handleWithoutRecoveryKey.source"
        title="Enter your handle without your recovery key."
        autocomplete="username"
        autocapitalize="off"
        spellcheck="false"
        maxlength="254"
        placeholder="alice.bsky.social"
        @input="edit"
        @compositionstart="close"
        @compositionend="edit"
        @keydown="keydown"
      />
      <div
        ref="list"
        id="handle-options"
        class="item-row-group"
        role="listbox"
        aria-label="Handle suggestions"
        :hidden="!actors.length"
        @mousedown.prevent
      >
        <button
          v-for="(actor, index) in actors"
          :key="actor.handle"
          :id="`handle-${index}`"
          type="button"
          class="item-row"
          role="option"
          tabindex="-1"
          :aria-selected="active === index"
          @click="select(actor.handle)"
        >
          <span class="avatar">
            <img v-if="actor.avatar" alt="" referrerpolicy="no-referrer" :src="actor.avatar" />
          </span>
          <span class="handle">{{ actor.handle }}</span>
        </button>
      </div>
    </div>
    <!-- Keep the list in place until the click submits the form. -->
    <button class="pill primary" :disabled="opening" data-continue @pointerdown.prevent>
      <template v-if="opening">Opening your provider…</template>
      <template v-else>Continue <span aria-hidden="true">→</span></template>
    </button>
    <p id="search-status" role="status" :class="{ 'sr-only': !message }">{{ message || count }}</p>
  </div>
</template>

<style scoped>
.picker {
  margin: 8px 0 18px;
}
@media (max-width: 32rem) {
  [data-continue] {
    width: 100%;
  }
}
#handle {
  margin: 0;
}
[role='listbox'] {
  width: 100%;
  margin-top: 4px;
  padding: 4px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 6px 6px -4px #0003;
  max-height: 40dvh;
  overflow-y: auto;
  overscroll-behavior: contain;
}
[role='listbox']:not([hidden]) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
[role='option'] {
  display: flex;
  align-items: center;
  width: 100%;
  margin: 0;
  padding: 6px 8px;
  border: 0;
  color: inherit;
  font: 1rem system-ui;
  height: 2.75rem;
  gap: 12px;
  cursor: pointer;
}
@layer base {
  #handle-options > button {
    background: transparent;
  }
}
[aria-selected='true'] {
  background: var(--soft);
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
@media (forced-colors: active) {
  [aria-selected='true'] {
    outline-color: Highlight;
  }
}
.avatar {
  background: var(--line);
  flex: none;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 50%;
  overflow: hidden;
}
.avatar img {
  width: 100%;
  height: 100%;
}
.handle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
