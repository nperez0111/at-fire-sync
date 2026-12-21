<script setup lang="ts">
import type { WorkspaceData } from '../../shared/settings'
import { openDevices } from '../../src/client/devices'
import Collection from '../components/unlock/Collection.vue'
import { useCollectionPage } from '../composables/useUnlockedCollection'

const account = await usePageData<WorkspaceData>('/api/devices')
const { screen, session } = useCollectionPage(
  () => import('../components/devices/Browser.vue'),
  openDevices,
  (current, afterWrite) => ({
    rename: (id, name) => afterWrite(current.rename(id, name)),
    remove: (id) => afterWrite(current.remove(id)),
  }),
)
</script>

<template>
  <Collection
    v-slot="{ view }"
    :account="account"
    collection="clients"
    title="Devices"
    :session="session"
  >
    <component :is="screen" v-bind="view" :did="account.did" />
  </Collection>
</template>
