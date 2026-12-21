<script setup lang="ts">
import type { WorkspaceData } from '../../shared/settings'
import { openPasswords, PasswordRefreshError } from '../../src/client/passwords'
import PasswordBrowser from '../components/passwords/Browser.vue'
import Collection from '../components/unlock/Collection.vue'
import { useUnlockedCollection } from '../composables/useUnlockedCollection'

const account = await usePageData<WorkspaceData>('/api/passwords')
const session = useUnlockedCollection(openPasswords, {
  refreshError: PasswordRefreshError,
  bind: (session, afterWrite) => ({
    save: (id, username, password) => afterWrite(session.save(id, username, password)),
  }),
})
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
