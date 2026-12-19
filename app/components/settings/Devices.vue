<script setup lang="ts">
import type { Device } from '../../../shared/settings'
import DeviceRow from './DeviceRow.vue'

defineProps<{ devices: Device[]; linked: boolean }>()
</script>

<template>
  <section id="devices">
    <div class="af-row">
      <h2>Devices · {{ devices.length }}</h2>
      <a v-if="linked" class="af-small" href="/pair">
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linejoin="round"
        >
          <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM17.5 14v7M14 17.5h7" />
        </svg>
        Pair a phone
      </a>
      <a v-else class="af-small" href="/setup">Set up Sync</a>
    </div>
    <div v-if="devices.length" class="device-list">
      <DeviceRow v-for="device in devices" :key="device.id" :device="device" />
    </div>
    <p v-else>No devices registered yet.</p>
  </section>
</template>

<style scoped>
#devices h2 {
  margin: 0;
  font-size: 1.5rem;
}
#devices .af-small {
  gap: 0.55rem;
}
.device-list {
  border: 1px solid var(--line);
  border-radius: 1.2rem;
  background: var(--panel);
  margin-top: 1rem;
}
</style>
