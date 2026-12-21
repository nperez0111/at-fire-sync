<script setup lang="ts">
import type { DeviceRecord } from '../../../src/client/devices'

defineProps<{ device: Pick<DeviceRecord, 'browser' | 'type'> }>()
</script>

<template>
  <span
    class="mark"
    :class="{
      zen: device.browser === 'Zen',
      firefox: device.browser === 'Firefox',
      fennec: device.browser === 'Fennec',
    }"
    aria-hidden="true"
  >
    <!-- Zen Browser mark: https://zen-browser.app/favicon.svg -->
    <svg
      v-if="device.browser === 'Zen'"
      width="36"
      height="36"
      viewBox="0 0 1024 1024"
      fill="none"
      stroke="currentColor"
    >
      <circle cx="512" cy="512" r="340" stroke-width="70" />
      <circle cx="512" cy="512" r="224.915" stroke-width="51" />
      <circle cx="512" cy="512" r="129.018" stroke-width="31" />
    </svg>
    <svg v-else width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor">
      <path v-if="device.type === 'Desktop'" d="M4 17V5h16v12M2 17h20l-2 2H4Z" />
      <path v-else-if="device.type === 'Tablet'" d="M4 2h16v20H4zM11 19h2" />
      <path v-else-if="device.type === 'Unknown'" d="M2 5h14v11H2zM9 16v3M5 19h8M18 10h4v11h-4z" />
      <path v-else d="M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2ZM11 19h2" />
    </svg>
  </span>
</template>

<style scoped>
.mark {
  display: grid;
  place-items: center;
  width: var(--device-mark-size, 3rem);
  aspect-ratio: 1;
  border-radius: 30%;
  background: var(--soft);
  color: var(--accent);
}
svg {
  width: 60%;
  height: auto;
  stroke-width: 1.7;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.zen {
  background: light-dark(#f2f0e3, #212121);
  color: light-dark(#f76f53, #e8e5da);
  box-shadow:
    inset 0 0 0 1px light-dark(transparent, #ffffff30),
    0 2px 4px light-dark(transparent, #0003);
}
.zen svg {
  width: 100%;
  filter: drop-shadow(0 1px 1px light-dark(transparent, #0009));
}
.firefox {
  background: light-dark(#ffeadb, #5c3026);
  color: light-dark(#b43a04, #ffae79);
}
.fennec {
  background: light-dark(#dff5f0, #16433f);
  color: light-dark(#11685c, #8ae8d6);
}
</style>
