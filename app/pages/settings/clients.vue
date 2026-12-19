<script setup lang="ts">
import type { SettingsData } from '../../../shared/settings'
import Dashboard from '../../components/settings/Dashboard.vue'

const account = await usePageData<SettingsData>('/api/settings/clients')
</script>

<template>
  <Dashboard v-if="account" :account="account" clients-first />
</template>
