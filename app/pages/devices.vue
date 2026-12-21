<script setup lang="ts">
import type { WorkspaceData } from '../../shared/settings'
import { openDevices } from '../../src/client/devices'
import DeviceBrowser from '../components/devices/Browser.vue'
import Collection from '../components/unlock/Collection.vue'
import { useUnlockedCollection } from '../composables/useUnlockedCollection'

const account = await usePageData<WorkspaceData>('/api/devices')
const session = useUnlockedCollection(openDevices, (current, afterWrite) => ({
  rename: (id, name) => afterWrite(current.rename(id, name)),
  remove: (id) => afterWrite(current.remove(id)),
}))
</script>

<template>
  <Collection
    v-slot="{ view }"
    :account="account"
    collection="clients"
    title="Devices"
    :session="session"
  >
    <DeviceBrowser v-bind="view" :did="account.did" />
  </Collection>
</template>
