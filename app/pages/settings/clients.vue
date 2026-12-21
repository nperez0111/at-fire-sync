<script setup lang="ts">
import { workspaceIdentity } from '../../../shared/settings'
import type { SettingsData } from '../../../shared/settings'
import WorkspaceShell from '../../components/workspace/Shell.vue'
import AccountBack from '../../components/settings/AccountBack.vue'
import Devices from '../../components/settings/Devices.vue'
import { deviceGroups } from '../../../src/client/overview'

const data = await usePageData<SettingsData>('/api/settings/clients')
const groups = deviceGroups(data.devices)
</script>

<template>
  <WorkspaceShell v-if="data" v-bind="workspaceIdentity(data)" :status="data.status">
    <div id="overview" class="af-setup clients">
      <AccountBack href="/settings/account#security">Back to account security</AccountBack>
      <header class="af-row">
        <h1>Device access</h1>
        <a class="add af-small" :href="data.linked ? '/setup#add' : '/setup'">Add a device</a>
      </header>
      <p v-if="data.change" role="status">
        <bdi>{{ data.change.name }}</bdi>
        {{
          data.change.disconnected
            ? 'disconnected. New Sync requests from this device are blocked immediately.'
            : 'renamed.'
        }}
      </p>
      <p class="scope">
        Manage which devices can sync with this server. <a href="/devices">Browse synced tabs</a>
      </p>
      <Devices v-bind="groups" :linked="data.linked">
        <p v-if="!data.devices.length">
          No devices connected. Choose Add a device to set up Firefox.
        </p>
        <p v-else>
          Use a device’s menu to rename or disconnect it. Disconnecting keeps local data and your
          Space intact.
        </p>
      </Devices>
      <section class="storage af-row">
        <h2>Data in your Space</h2>
        <a class="af-small" href="/settings/account#data">View storage by data type</a>
      </section>
    </div>
  </WorkspaceShell>
</template>

<style scoped>
.clients {
  --overview-inset: clamp(16px, 2vw, 24px);
  margin: 0 auto;
  width: min(100%, 56rem);
  padding: clamp(14px, 2.4vw, 32px);
  font: 15px/1.45 var(--sans);
}
.clients h1 {
  font-size: clamp(26px, 3vw, 36px);
  margin: 0;
}
.clients header {
  margin: 6px 0 8px;
}
.clients :is(header, .storage) {
  gap: 14px;
}
.clients :deep(.af-action),
.clients :deep(.af-small) {
  min-height: 44px;
}
@media (max-width: 480px) {
  .clients :deep(.af-row:has(.af-action)) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
}
.storage {
  margin-top: 16px;
}
#devices,
.storage {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: var(--overview-inset);
}
.storage h2 {
  margin: 0;
  font-size: 20px;
}
.clients p {
  margin: 0;
  color: var(--muted);
}
.clients .scope {
  margin-bottom: 16px;
}
.scope a {
  font-weight: 600;
  text-underline-offset: 3px;
}
.clients [role='status'] {
  padding: 14px;
  border-radius: 12px;
  margin-bottom: 16px;
  background: var(--soft);
  color: var(--ink);
}
</style>
