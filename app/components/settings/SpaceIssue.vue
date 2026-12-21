<script setup lang="ts">
import type { SyncStatus } from '../../../shared/settings'

defineProps<{
  issue?: SyncStatus['spaceIssue']
  loading?: boolean
  path: '/settings' | '/settings/account'
}>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="space-issue" aria-live="polite">
    <p v-if="loading">Loading totals from your Space…</p>
    <p v-else-if="issue === 'authorization'">
      Sign in again with the same account and approve access to your Firefox Space.
    </p>
    <p v-else-if="issue === 'format'">
      This server can’t read the format of your Sync data. Keep your recovery key and contact the
      server operator. Don’t reset Sync.
    </p>
    <p v-else>Storage totals are unavailable. We couldn’t verify the contents of your Space.</p>
    <a v-if="issue === 'authorization'" class="pill" :href="`/signin?returnTo=${path}`"
      >Sign in again</a
    >
    <button v-else-if="!loading" class="pill" type="button" @click="$emit('retry')">
      Retry loading totals
    </button>
  </div>
</template>

<style scoped>
.space-issue p {
  color: var(--muted);
  margin: 0.75rem 0;
}
.space-issue .pill {
  min-height: 44px;
  padding: 0.55rem 0.85rem;
  font-size: 0.88rem;
  border-color: var(--border);
  color: var(--accent);
  text-decoration: none;
}
</style>
