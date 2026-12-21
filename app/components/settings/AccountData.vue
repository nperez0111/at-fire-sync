<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { AccountPageData } from '../../../shared/settings'
import { needsFirefoxSetup } from '../../../src/client/overview'
import SpaceIssue from './SpaceIssue.vue'
import { elapsed } from './elapsed'
import Icon from '../library/Icon.vue'
import { collectionRows, numbers, size } from './storage'

const { linked, status, loading } = defineProps<
  Pick<AccountPageData, 'linked' | 'status'> & { loading?: boolean }
>()
defineEmits<{ retry: [] }>()
const rows = computed(() =>
  collectionRows(status.collections).map((row) => {
    const date = new Date(row.modified * 1000)
    return {
      ...row,
      updated: row.modified && Number.isFinite(date.getTime()) ? date : undefined,
    }
  }),
)
const total = computed(() => rows.value.reduce((sum, row) => sum + row.bytes, 0))
const hasInspector = computed(() => rows.value.some((row) => row.inspector))
const now = ref(0)
let timer: number
onMounted(() => {
  now.value = Date.now()
  timer = window.setInterval(() => (now.value = Date.now()), 60_000)
})
onBeforeUnmount(() => window.clearInterval(timer))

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
          Pick a type to inspect its records as JSON.
          <template v-if="linked">Browse from the menu.</template>
          <template v-else>Use the menu to browse without linking Firefox.</template>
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
                <span v-if="row.updated">
                  Updated
                  <time
                    :datetime="row.updated.toISOString()"
                    :title="now ? row.updated.toLocaleString() : undefined"
                  >
                    <template v-if="now"
                      >{{ elapsed(row.updated, now)
                      }}<span class="sr-only"> ({{ row.updated.toLocaleString() }})</span></template
                    >
                    <template v-else>{{ row.updated.toUTCString() }}</template>
                  </time>
                </span>
                <span v-else>Update time unavailable</span>
              </span>
              <span class="share">
                <span><b>{{ payload(row.bytes) }}</b> · {{ share(row.bytes) }}</span>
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

<style scoped src="./account-data.css"></style>
