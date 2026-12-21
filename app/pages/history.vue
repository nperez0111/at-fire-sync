<script setup lang="ts">
import type { WorkspaceData } from '../../shared/settings'
import { openHistory } from '../../src/client/history-source'
import Collection from '../components/unlock/Collection.vue'
import { useCollectionPage } from '../composables/useUnlockedCollection'

const account = await usePageData<WorkspaceData>('/api/history')
const { screen, session } = useCollectionPage(
  () => import('../components/history/Timeline.vue'),
  (prepared, signal, invalidate) =>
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
    <component :is="screen" v-bind="view" />
  </Collection>
</template>
