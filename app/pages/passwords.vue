<script setup lang="ts">
import type { WorkspaceData } from '../../shared/settings'
import { openPasswords } from '../../src/client/passwords'
import Collection from '../components/unlock/Collection.vue'
import { useCollectionPage } from '../composables/useUnlockedCollection'

const account = await usePageData<WorkspaceData>('/api/passwords')
const { screen, session } = useCollectionPage(
  () => import('../components/passwords/Browser.vue'),
  openPasswords,
  (current, afterWrite) => ({
    save: (id, username, password) => afterWrite(current.save(id, username, password)),
  }),
)
</script>

<template>
  <Collection
    v-slot="{ view }"
    :account="account"
    collection="passwords"
    title="Passwords"
    :session="session"
  >
    <component :is="screen" v-bind="view" />
  </Collection>
</template>
