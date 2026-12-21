<script setup lang="ts">
import type { WorkspaceData } from '../../shared/settings'
import { openPasswords } from '../../src/client/passwords'
import PasswordBrowser from '../components/passwords/Browser.vue'
import Collection from '../components/unlock/Collection.vue'
import { useUnlockedCollection } from '../composables/useUnlockedCollection'

const account = await usePageData<WorkspaceData>('/api/passwords')
const session = useUnlockedCollection(openPasswords, (current, afterWrite) => ({
  save: (id, username, password) => afterWrite(current.save(id, username, password)),
}))
</script>

<template>
  <Collection
    v-slot="{ view }"
    :account="account"
    collection="passwords"
    title="Passwords"
    :session="session"
  >
    <PasswordBrowser v-bind="view" />
  </Collection>
</template>
