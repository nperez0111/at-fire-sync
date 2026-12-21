<script setup lang="ts">
import type { Device } from '../../../shared/settings'
import DeviceRow from './DeviceRow.vue'
import PairLink from './PairLink.vue'

defineProps<{ confirmed: Device[]; otherDevices: Device[]; sessions: Device[]; linked: boolean }>()
</script>

<template>
  <section id="devices">
    <div class="af-row">
      <h2>
        Synced devices on this server <small v-if="confirmed.length">{{ confirmed.length }}</small>
      </h2>
      <PairLink v-if="linked" phone />
    </div>
    <slot />
    <div v-if="confirmed.length" class="device-list">
      <DeviceRow v-for="device in confirmed" :key="device.id" :device="device" />
    </div>
    <section v-if="otherDevices.length" class="group">
      <h2>Unconfirmed devices</h2>
      <p>These devices are registered, but we can’t confirm an active Sync session.</p>
      <div class="device-list">
        <DeviceRow v-for="device in otherDevices" :key="device.id" :device="device" />
      </div>
    </section>
    <section v-if="sessions.length" class="group">
      <h2>Pending Firefox sessions</h2>
      <p>
        Firefox can start syncing before it registers a device. These sessions aren’t included in
        the device count.
      </p>
      <div class="device-list">
        <DeviceRow v-for="session in sessions" :key="session.id" :device="session" />
      </div>
    </section>
  </section>
</template>

<style scoped>
#devices {
  scroll-margin-top: 1rem;
  border: 1px solid var(--line);
  padding: var(--overview-inset, 16px);
  border-radius: 16px;
}
#devices .af-row {
  margin: 0 0 12px;
}
#devices h2 {
  display: flex;
  gap: 9px;
  align-items: center;
  margin: 0;
  font-size: 20px;
}
.group {
  margin-top: 22px;
}
#devices .group h2 {
  font-size: 17px;
  letter-spacing: -0.02em;
}
#devices .group p {
  margin: 6px 0 12px;
  font-size: 14px;
  color: var(--muted);
}
small {
  background: var(--soft);
  color: var(--muted);
  font: 600 14px/1.5 var(--sans);
  letter-spacing: normal;
  padding: 1px 9px;
  border-radius: 12px;
}
.device-list {
  border-block: 1px solid var(--line);
}
#devices > .device-list {
  margin-top: 14px;
}
</style>
