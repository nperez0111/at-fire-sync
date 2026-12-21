<script setup lang="ts">
import { workspaceIdentity } from '../../../shared/settings'
import WorkspaceShell from '../../components/workspace/Shell.vue'
import WorkspaceRetry from '../../components/workspace/Retry.vue'
import Dashboard from '../../components/settings/Dashboard.vue'

const data = await useWorkspacePage('/api/settings')
</script>

<template>
  <WorkspaceRetry v-if="'retryAfter' in data" :seconds="data.retryAfter" />
  <WorkspaceShell v-else v-bind="workspaceIdentity(data)" :status="data.status">
    <Dashboard :account="data" />
  </WorkspaceShell>
</template>
