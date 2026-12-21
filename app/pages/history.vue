<script setup lang="ts">
import type { WorkspaceData } from '../../shared/settings'
import { openHistory } from '../../src/client/history-source'
import Timeline from '../components/history/Timeline.vue'
import Collection from '../components/unlock/Collection.vue'
import { useUnlockedCollection } from '../composables/useUnlockedCollection'

const account = await usePageData<WorkspaceData>('/api/history')
const session = useUnlockedCollection((prepared, signal, invalidate) =>
  openHistory(prepared, signal, () =>
    invalidate('Your sign-in changed. Reload this page to continue.'),
  ),
)
</script>

<template>
  <Collection
    v-slot="{ view }"
    :account="account"
    collection="history"
    title="History"
    :session="session"
  >
    <Timeline v-bind="view" />
  </Collection>
</template>
