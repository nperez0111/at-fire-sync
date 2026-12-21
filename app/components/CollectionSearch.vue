<script setup lang="ts">
import { ref } from 'vue'

defineOptions({ inheritAttrs: false })
defineProps<{ disabled?: boolean; clearLabel?: string }>()
const emit = defineEmits<{ keydown: [event: KeyboardEvent] }>()
const query = defineModel<string>({ required: true })
const input = ref<HTMLInputElement>()

function focus(options?: FocusOptions) {
  input.value?.focus(options)
}
function clear() {
  query.value = ''
  focus()
}
defineExpose({ input, focus, clear })
</script>

<template>
  <div class="search">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <path d="m15 15 6 6" />
    </svg>
    <input
      ref="input"
      v-model="query"
      v-bind="$attrs"
      type="search"
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      :disabled="disabled"
      @keydown="emit('keydown', $event)"
    />
    <button
      v-if="query"
      class="erase"
      type="button"
      :aria-label="clearLabel ?? 'Clear search'"
      :disabled="disabled"
      @click="clear"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
    </button>
  </div>
</template>

<style scoped>
.search {
  position: relative;
  display: block;
  min-width: 0;
  flex: 1 1 16rem;
}
.search > svg {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  left: 0.85rem;
  width: 1.1rem;
  fill: none;
  stroke: var(--muted);
  stroke-width: 2;
  pointer-events: none;
}
.search:focus-within > svg {
  stroke: var(--accent);
}
.erase svg {
  width: 1.15rem;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-width: 2;
}
.search input:focus {
  border-color: var(--accent);
}
.search input {
  font: inherit;
  font-size: 1rem;
  width: 100%;
  min-width: 0;
  min-height: var(--search-min-height, auto);
  height: 2.8rem;
  padding: 0 0.65rem 0 2.45rem;
  background: var(--field);
  color: var(--ink);
  border: 1px solid var(--border);
  border-radius: 0.8rem;
}
.search input:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
.search input:not(:placeholder-shown) {
  padding-right: 2.9rem;
}
.search input::-webkit-search-cancel-button {
  appearance: none;
}
.search .erase {
  position: absolute;
  right: 0;
  top: 0;
  width: 2.8rem;
  height: 100%;
  min-height: 44px;
  background: transparent;
  border: 0;
  cursor: pointer;
  color: var(--accent);
  display: grid;
  place-items: center;
  font: 1.3rem/1 var(--sans);
  padding: 0;
  border-radius: 0.7rem;
}
.search .erase:focus-visible {
  outline-offset: -4px;
}
.search .erase:enabled:is(:hover, :focus-visible) {
  background: var(--soft);
  text-decoration: none;
}
.search .erase:enabled:active {
  background: var(--line);
}
@media (prefers-reduced-motion: no-preference) {
  .search > svg {
    transition: stroke var(--motion-fast) var(--motion-ease);
  }
  .search input {
    transition: border-color var(--motion-fast) var(--motion-ease);
  }
  .erase {
    transition: background-color var(--motion-fast) var(--motion-ease);
  }
  .erase svg {
    animation: appear var(--motion-settle) var(--motion-ease);
    transition: scale var(--motion-fast) var(--motion-ease);
  }
  .erase:enabled:active svg {
    scale: 0.85;
  }
  @keyframes appear {
    from {
      opacity: 0;
      scale: 0.85;
    }
  }
}
button:disabled,
input:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
