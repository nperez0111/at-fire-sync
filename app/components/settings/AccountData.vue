<script setup lang="ts">
import { computed } from 'vue'
import type { AccountPageData } from '../../../shared/settings'
import { needsFirefoxSetup } from '../../../src/client/overview'
import SpaceIssue from './SpaceIssue.vue'
import UpdatedTime from './UpdatedTime.vue'
import { useClock } from './useClock'
import Icon from '../library/Icon.vue'
import { collectionRows, numbers, size } from './storage'

const { linked, status, loading } = defineProps<
  Pick<AccountPageData, 'linked' | 'status'> & { loading?: boolean }
>()
defineEmits<{ retry: [] }>()
const rows = computed(() => collectionRows(status.collections))
const total = computed(() => rows.value.reduce((sum, row) => sum + row.bytes, 0))
const hasInspector = computed(() => rows.value.some((row) => row.inspector))
const now = useClock(60_000)

function payload(bytes: number) {
  if (bytes < 1024) return bytes ? '<1 KiB' : '0 KiB'
  return size(bytes)
}

function share(bytes: number) {
  const percent = total.value ? (100 * bytes) / total.value : 0
  if (percent > 99.9 && bytes < total.value) return '>99.9%'
  return percent > 0 && percent < 0.1 ? '<0.1%' : `${numbers.format(percent)}%`
}
</script>

<template>
  <div class="usage">
    <template v-if="rows.length">
      <p>
        <strong>{{ payload(total) }}</strong> across {{ rows.length }}
        {{ rows.length === 1 ? 'data type' : 'data types' }}
      </p>
      <p class="legend">
        <template v-if="hasInspector">
          Select a data type to inspect its JSON records.
          <template v-if="!linked">Use the menu to browse without linking Firefox.</template>
        </template>
        <span class="sr-only">Share of encrypted data, largest first.</span>
      </p>
      <ul class="item-row-group item-row-divided" aria-label="Sync collections">
        <li v-for="row in rows" :key="row.name">
          <component
            :is="row.inspector ? 'a' : 'div'"
            class="collection"
            :class="{ 'item-row': row.inspector }"
            :href="row.inspector"
            :aria-label="
              row.inspector
                ? `Inspect records in ${row.title ? `${row.title} (${row.name})` : row.name}`
                : undefined
            "
            :aria-describedby="row.inspector ? `usage-${row.name}` : undefined"
          >
            <span class="name"
              ><bdi>{{ row.title ?? row.name }}</bdi><Icon v-if="row.inspector" name="next"
            /></span>
            <span :id="row.inspector ? `usage-${row.name}` : undefined" class="details">
              <span class="meta">
                <span
                  >{{ numbers.format(row.count) }}
                  {{ row.count === 1 ? 'record' : 'records' }}</span
                >
                <UpdatedTime :seconds="row.modified" :now="now" />
              </span>
              <span class="share">
                <span class="values"
                  ><b>{{ payload(row.bytes) }}</b> <span>{{ share(row.bytes) }}</span></span
                >
                <progress aria-hidden="true" :value="total ? row.bytes / total : 0" />
              </span>
            </span>
          </component>
        </li>
      </ul>
    </template>
    <p v-else-if="status.collections !== undefined">
      <strong>0 KiB</strong> across 0 data types. Your Space has no synced records.
    </p>
    <p v-else-if="needsFirefoxSetup(linked, status)">
      Set up Firefox to start syncing with your Space.
    </p>
    <SpaceIssue
      v-else
      :issue="status.spaceIssue"
      :loading="loading"
      path="/settings/account"
      @retry="$emit('retry')"
    />
  </div>
</template>

<style scoped>
.usage {
  container-type: inline-size;
  font-variant-numeric: tabular-nums;
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}
p,
.meta,
.share {
  color: var(--muted);
}
strong {
  color: var(--accent);
  font-size: 1.25rem;
  letter-spacing: -0.035em;
}
.legend {
  margin-top: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
  font-size: 14px;
}
ul {
  list-style: none;
  padding: 0;
  margin: 0 0 -8px;
}
.collection {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 32%);
  gap: 4px 16px;
  position: relative;
  padding: 10px 52px 10px 12px;
}
a.collection:focus-visible {
  background: var(--soft);
}
a.collection:is(:focus-visible, :active) .name {
  color: var(--accent);
}
@media (hover: hover) {
  a.collection:hover .name {
    color: var(--accent);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .name {
    transition: color 160ms ease-out;
  }
  .name svg {
    transition: translate 160ms ease-out;
  }
  a.collection:is(:focus-visible, :active) svg {
    translate: 3px 0;
  }
  @media (hover: hover) {
    a.collection:hover svg {
      translate: 3px 0;
    }
  }
}
.name {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.35;
}
.name svg {
  position: absolute;
  right: 12px;
  top: calc(50% - 10px);
  width: 17px;
  height: 20px;
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
}
.details {
  display: contents;
}
.meta,
.share {
  font-size: 0.8rem;
}
.meta {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
}
.meta > :first-child {
  color: var(--ink);
  font-weight: 550;
}
.share {
  grid-area: 1 / 2 / 3;
  align-self: center;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  text-align: right;
}
.values {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0 4px;
}
.share b {
  text-align: left;
  color: var(--ink);
  font-size: 0.87rem;
}
progress {
  appearance: none;
  display: block;
  min-width: 0;
  width: 100%;
  height: 0.38rem;
  border: 0;
  border-radius: 1rem;
  overflow: hidden;
  background: var(--line);
}
progress::-webkit-progress-bar {
  background: var(--line);
}
progress::-webkit-progress-value {
  background: var(--accent);
}
progress::-moz-progress-bar {
  background: var(--accent);
}
@container (min-width: 39rem) {
  .meta {
    grid-template-columns: minmax(7rem, 35%) minmax(0, 1fr);
    gap: 14px;
  }
}
@container (max-width: 32rem) {
  .collection {
    grid-template-columns: minmax(0, 1fr) minmax(0, 46%);
    gap: 6px 12px;
    padding: 10px;
  }
  .name {
    position: relative;
    padding-right: 28px;
    grid-column: 1 / -1;
  }
  .name svg {
    right: 0;
  }
  .share {
    grid-area: 2 / 2;
    align-self: start;
    gap: 8px;
  }
}
@container (max-width: 17rem) {
  .collection {
    grid-template-columns: minmax(0, 1fr);
  }
  .share {
    grid-area: auto;
    text-align: left;
    gap: 5px;
  }
}
</style>
