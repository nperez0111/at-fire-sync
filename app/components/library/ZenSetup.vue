<script setup lang="ts">
defineProps<{ missing: boolean }>()
</script>
<template>
  <div class="zen-setup">
    <h3>{{ missing ? 'Zen hasn’t synced spaces yet' : 'No spaces in your latest sync' }}</h3>
    <p v-if="missing">
      In Zen, <a href="/setup">connect to AT Fire Sync</a>. Enable Spaces in Sync settings and
      choose Sync Now.
    </p>
    <p v-else>Create a space in Zen, then choose Sync Now to make it available here.</p>
  </div>
</template>
<style scoped>
.zen-setup {
  display: grid;
  gap: 12px;
  justify-items: inherit;
}
dialog .zen-setup {
  margin-block: 16px;
}
</style>
