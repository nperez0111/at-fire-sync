<script setup lang="ts">
import { workspaceIdentity } from '../../../shared/settings'
import type { AccountPageData } from '../../../shared/settings'
import AccountPanel from '../../components/settings/AccountPanel.vue'
import WorkspaceShell from '../../components/workspace/Shell.vue'

const data = await usePageData<AccountPageData>('/api/settings/account')
</script>

<template>
  <WorkspaceShell v-if="data" v-bind="workspaceIdentity(data)" :status="data.status">
    <AccountPanel :account="data" />
  </WorkspaceShell>
</template>
