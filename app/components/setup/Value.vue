<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { addressParts } from './address'

const props = defineProps<{ id: string; text: string; address?: boolean; again?: boolean }>()
const parts = computed(() =>
  props.address ? addressParts(props.text) : props.text.split(/(?<=\.)/),
)
const field = useTemplateRef<HTMLElement>('field')
const ready = ref(false)
const result = ref<'copied' | 'manual'>()
const copyLabel = computed(() => {
  const action =
    result.value === 'copied'
      ? 'Copied'
      : result.value === 'manual'
        ? 'Copy selected text:'
        : 'Copy'
  if (!props.address) return `${action} ${props.text}`
  return `${action} address for the account server${props.again ? ' again' : ''}`
})
let timer: ReturnType<typeof setTimeout>
onMounted(() => {
  ready.value = true
})
onUnmounted(() => clearTimeout(timer))

async function copy() {
  try {
    await navigator.clipboard.writeText(props.text)
    result.value = 'copied'
  } catch {
    if (field.value) window.getSelection()?.selectAllChildren(field.value)
    result.value = 'manual'
  }
  clearTimeout(timer)
  timer = setTimeout(() => {
    result.value = undefined
  }, 2500)
}
</script>

<template>
  <span class="value" :class="[result, { address }]">
    <strong v-if="address">Account server</strong>
    <code :id="id" ref="field">
      <template v-for="(part, index) in parts" :key="index">
        <wbr v-if="index" />{{ part }}
      </template>
    </code>
    <button
      v-if="ready"
      class="pill"
      :class="{ primary: address }"
      type="button"
      :aria-label="copyLabel"
      :aria-describedby="address ? id : undefined"
      @click="copy"
    >
      <template v-if="result === 'copied'"
        >Copied <span class="af-confirm" aria-hidden="true">✓</span></template
      >
      <template v-else-if="result === 'manual'">Copy selected text</template>
      <template v-else>{{ address ? 'Copy address' : 'Copy' }}</template>
    </button>
    <span class="sr-only" role="status">
      <template v-if="result === 'copied'">{{ copyLabel }}.</template>
      <template v-else-if="result === 'manual'">
        Automatic copy failed. Use your device’s Copy command on the selected text.
      </template>
    </span>
  </span>
</template>

<style scoped>
.value {
  display: flex;
  flex-wrap: wrap;
  background: var(--soft);
  margin-block: 0.6rem;
  padding: 0.4rem 0.55rem;
  align-items: center;
  gap: 0.5rem 0.85rem;
  border-radius: 0.8rem;
}
code {
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: all;
  font-size: 0.9rem;
}
.value:not(.address) code {
  flex: 1 1 max-content;
  max-width: 100%;
  padding: 0.2rem;
}
.value.copied {
  box-shadow: inset 0 0 0 2px var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, var(--panel));
}
.value.manual {
  box-shadow: inset 0 0 0 2px var(--error);
}
@media (prefers-reduced-motion: no-preference) {
  .value {
    transition:
      box-shadow 160ms ease-out,
      background-color 160ms ease-out;
  }
  .copied .af-confirm {
    animation-duration: 180ms;
    animation-timing-function: ease-out;
  }
}
.address {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.2rem 0.75rem;
  line-height: 1.4;
  margin-block: 0.65rem;
  padding: 0.85rem;
}
.address strong {
  font-size: 0.9rem;
}
.address code {
  font-family: var(--sans);
  font-weight: 550;
}
button {
  width: 11em;
  max-width: 100%;
  min-height: 44px;
  gap: 0.35em;
}
button span {
  font: inherit;
}
.address button {
  grid-area: 1 / 2 / 3;
  padding: 0.7rem 1rem;
  font-size: 0.95rem;
}
button:not(.primary) {
  flex: none;
  width: 6.4em;
  line-height: 1.15;
  background: var(--paper);
  color: var(--accent);
  border-color: var(--border);
  padding: 0.2rem 0.35rem;
}
.value.copied button {
  color: var(--inverse);
  background: var(--ink);
  font-weight: 750;
}
.copied button:not(.primary) {
  border-color: var(--ink);
}
@media (hover: hover) {
  .value:not(.copied) button:not(.primary):enabled:hover {
    background: var(--soft);
    border-color: currentColor;
  }
}
@media (max-width: 36rem) {
  .value:not(.address) code {
    font-size: 0.8rem;
    padding-inline: 0;
  }
  .address {
    margin-inline-start: -1.35rem;
    grid-template-columns: minmax(0, 1fr);
    padding: 0.55rem 0.65rem;
    gap: 0.25rem;
  }
  .address code {
    font-size: 0.88rem;
  }
  .address button {
    grid-area: auto;
    margin-top: 0.3rem;
    padding-block: 0.45rem;
    justify-self: end;
  }
  button:not(.primary) {
    margin-inline-start: auto;
    font-size: 0.875rem;
    line-height: 1.25;
  }
}
</style>
