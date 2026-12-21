<script setup lang="ts">
import LibraryPage from '../components/library/Page.vue'
import WorkspaceRetry from '../components/workspace/Retry.vue'
import { computed } from 'vue'

// Switching library views keeps the same mounted unlock panel.
// The library restores scroll only once the verified rows are mounted.
definePageMeta({ path: '/:library(bookmarks|zen)', key: 'library', scrollToTop: false })
const route = useRoute()
const router = useRouter()
const zenOnly = computed(() => route.path.toLowerCase().replace(/\/+$/, '') === '/zen')
const demo = !zenOnly.value && Object.hasOwn(route.query, 'demo')
const account = demo
  ? undefined
  : await useWorkspacePage(zenOnly.value ? '/api/zen' : '/api/bookmarks')

function navigate(view: 'bookmarks' | 'zen') {
  if (account) void router.push(view === 'zen' ? '/zen' : '/bookmarks')
}
</script>
<template>
  <WorkspaceRetry v-if="account && 'retryAfter' in account" :seconds="account.retryAfter" />
  <LibraryPage v-else :account="account" :zen-only="zenOnly" @library-view="navigate" />
</template>
