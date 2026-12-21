<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SyncedTab } from '../../../src/client/device-tabs'
import Timestamp from '../settings/Timestamp.vue'

const props = defineProps<{
  name: string
  tabs: SyncedTab[]
  searching: boolean
  hiddenCount: number
}>()
const multipleWindows = computed(() => new Set(props.tabs.map((tab) => tab.window)).size > 1)
const query = ref('')
const search = ref<HTMLInputElement>()
function clearSearch() {
  query.value = ''
  search.value?.focus()
}
const expanded = ref(props.searching)
const toggle = ref<HTMLButtonElement>()
function collapse() {
  expanded.value = false
  toggle.value?.focus()
}
const visible = computed(() => {
  const terms = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  return terms.length
    ? props.tabs.filter((tab) => terms.every((term) => tab.search.includes(term)))
    : props.tabs
})
const count = computed(
  () =>
    `${props.tabs.length} ${props.searching ? 'matching' : 'open'} ${props.tabs.length === 1 ? 'tab' : 'tabs'}`,
)
</script>
<template>
  <button
    v-if="tabs.length || hiddenCount"
    ref="toggle"
    type="button"
    class="tab-count"
    :aria-label="`${count} on ${name}`"
    :aria-expanded="expanded"
    @click="expanded = !expanded"
  >
    {{ count }}
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path d="m3 6 5 5 5-5" />
    </svg>
  </button>
  <span v-else class="tab-count">{{ count }}</span>
  <div v-if="expanded" class="tabs" @keydown.esc="collapse">
    <div v-if="tabs.length && !searching" class="search">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="10" cy="10" r="7" />
        <path d="m15 15 6 6" />
      </svg>
      <input
        ref="search"
        v-model="query"
        type="search"
        placeholder="Search tabs"
        :aria-label="`Search tabs on ${name}`"
        aria-describedby="devices-title-privacy"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        @keydown.esc.prevent.stop="!$event.isComposing && (query ? clearSearch() : collapse())"
      />
      <button
        v-if="query"
        class="erase"
        type="button"
        :aria-label="`Clear tab search on ${name}`"
        @click="clearSearch"
      >
        ×
      </button>
    </div>
    <p v-if="query.trim()" role="status">
      {{ visible.length ? `${visible.length} of ${tabs.length} shown` : 'No matching tabs.' }}
    </p>
    <p v-if="hiddenCount">
      {{ hiddenCount }} unavailable or unsupported {{ hiddenCount === 1 ? 'tab' : 'tabs' }} hidden.
    </p>
    <p v-if="!tabs.length">No web tabs to show.</p>
    <ul v-else-if="visible.length" class="item-row-group item-row-divided">
      <li v-for="tab in visible" :key="tab.key">
        <a class="item-row" :href="tab.href" target="_blank" rel="noopener noreferrer">
          <bdi>{{ tab.title }}</bdi>
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M3 13 13 3M4 3h9v9" />
          </svg>
          <span class="meta">
            <strong v-if="tab.pinned">Pinned</strong>
            <span v-if="multipleWindows && tab.window">Window {{ tab.window }}</span>
            <bdi v-if="tab.group" class="group">{{ tab.group }}</bdi>
            <bdi>{{ tab.site }}</bdi>
            <span v-if="tab.lastUsed" class="time"
              >Last used <Timestamp :seconds="tab.lastUsed"
            /></span>
          </span>
        </a>
      </li>
    </ul>
    <button v-if="visible.length > 8" class="collapse" type="button" @click="collapse">
      Collapse tabs
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <path d="m3 10 5-5 5 5" />
      </svg>
    </button>
  </div>
</template>
<style scoped src="../collection-search.css"></style>
<style scoped src="./tabs.css"></style>
