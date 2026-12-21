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
    <button class="pill primary" :disabled="opening" data-continue @pointerdown.prevent>
      <template v-if="opening">Opening…</template>
      <template v-else>Continue <span class="arrow" aria-hidden="true">→</span></template>
    </button>
    <p
      id="search-status"
      role="status"
      :class="{ 'sr-only': opening || (!message && count !== 'No suggestions') }"
    >
      <template v-if="opening">Opening your provider…</template>
      <template v-else-if="count === 'No suggestions'"
        >No suggestions. You can still enter your full handle.</template
      >
      <template v-else>{{ message || count }}</template>
    </p>
  </div>
</template>

<style scoped>
#actor-picker {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 10rem;
  gap: 0.75rem;
  margin-top: 8px;
}
#search-status:not(.sr-only) {
  padding: 0.65rem 0.85rem;
  color: var(--ink);
  font-size: 0.9rem;
  line-height: 1.45;
}
[data-continue] {
  padding-inline: 1rem;
}
[data-continue]:disabled {
  opacity: 1;
  background: var(--action-primary-hover);
}
@media (max-width: 32rem) {
  #actor-picker {
    grid-template-columns: minmax(0, 1fr);
  }
}
#handle {
  margin: 0;
  height: 100%;
  caret-color: var(--focus);
}
#handle:focus {
  border-color: var(--focus);
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
#handle:user-invalid {
  border-color: var(--error);
}
[role='listbox'],
#search-status:not(.sr-only) {
  position: absolute;
  inset: 100% 0 auto;
  z-index: 1;
  width: 100%;
  margin: 8px 0 0;
  padding: 4px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 8px 20px -8px #10173340;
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
  font: 500 1rem var(--sans);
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
  color: var(--accent);
  background: var(--soft);
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
@media (prefers-reduced-motion: no-preference) {
  #handle,
  [data-continue] {
    transition:
      border-color var(--motion-fast) var(--motion-ease),
      background-color var(--motion-fast) var(--motion-ease);
  }
  .arrow {
    transition: translate var(--motion-settle) var(--motion-ease);
  }
  [data-continue]:is(:focus-visible, :hover) .arrow {
    translate: 3px;
  }
  [data-continue]:active .arrow {
    translate: 0;
  }
  [role='listbox']:not([hidden]) {
    animation: suggest var(--motion-fast) var(--motion-ease);
  }
  @keyframes suggest {
    from {
      opacity: 0;
      translate: 0 -3px;
    }
  }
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
