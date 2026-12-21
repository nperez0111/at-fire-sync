<script lang="ts">
import { nextTick, ref, type ComputedRef, type Ref } from 'vue'
import type CollectionSearch from './CollectionSearch.vue'

const pageSize = 100

// A separately scrolling list has a surrounding directory that includes the search controls.
export function useResultPages(
  matches: ComputedRef<readonly unknown[]>,
  directory?: Ref<HTMLElement | undefined>,
) {
  const search = ref<InstanceType<typeof CollectionSearch>>()
  const list = ref<HTMLElement>()
  const limit = ref(pageSize)
  const rows = () => list.value?.querySelectorAll<HTMLElement>('.item-row')

  function scrollListToTop() {
    if (directory && list.value) list.value.scrollTop = 0
  }
  function resetPages() {
    limit.value = pageSize
    scrollListToTop()
    const container = directory?.value ?? list.value
    if (container && container.getBoundingClientRect().top < 0)
      container.scrollIntoView({ block: 'start' })
  }
  function includeRow(index: number) {
    if (index >= limit.value) limit.value = Math.ceil((index + 1) / pageSize) * pageSize
  }
  async function showMore() {
    const first = limit.value
    includeRow(first)
    await nextTick()
    rows()?.[first]?.focus()
  }
  function move(event: KeyboardEvent, step: number) {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey)
      return
    const items = rows()
    if (!items?.length) return
    event.preventDefault()
    const next = Array.from(items).findIndex((row) => row === event.target) + step
    if (next < 0) search.value?.focus()
    else if (next === limit.value && next < matches.value.length) void showMore()
    else if (directory && next < matches.value.length) void nextTick(() => rows()?.[next]?.focus())
    else items[next]?.focus()
  }
  function backToTop() {
    scrollListToTop()
    window.scrollTo({ top: 0, behavior: 'instant' })
    search.value?.focus({ preventScroll: true })
  }
  return { search, list, limit, resetPages, includeRow, move, showMore, backToTop }
}
</script>

<script setup lang="ts">
defineProps<{ count: number; limit: number; disabled?: boolean }>()
defineEmits<{ more: []; top: [] }>()
</script>

<template>
  <div v-if="count > 12" class="pagination">
    <button v-if="count > limit" class="more" :disabled="disabled" @click="$emit('more')">
      <slot />
    </button>
    <button class="top" :disabled="disabled" @click="$emit('top')">Back to top</button>
  </div>
</template>

<style scoped>
.pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  padding-block: 1rem;
}
button {
  min-height: 44px;
  padding: 0.55rem 0.6rem;
  scroll-margin-top: var(--result-scroll-margin, 0);
  font: 600 0.85rem var(--sans);
  color: var(--accent);
  background: transparent;
  cursor: pointer;
  border: 0;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
.underlined button:hover {
  text-decoration: underline;
}
.padded button {
  padding-block: 0.65rem;
}
.padded .top {
  border-radius: 0.6rem;
}
.padded button:hover:enabled {
  background: var(--soft);
}
.more {
  background: var(--soft);
  border-radius: 2rem;
}
@media (max-width: 370px) {
  button {
    font-size: 0.8rem;
    padding-inline: 0.45rem;
  }
}
</style>
