<script setup lang="ts">
import type { SettingsData } from '../../../shared/settings'
import Dashboard from '../../components/settings/Dashboard.vue'

const account = await usePageData<SettingsData>('/api/settings')
</script>

<template>
  <Dashboard v-if="account" :account="account" />
</template>
