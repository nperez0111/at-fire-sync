<script setup lang="ts">
const { state } = useLibrary()
</script>
<template>
  <div class="zen-progress" role="status">
    <span>{{
      state.zenProgress?.total
        ? `Opening spaces · ${state.zenProgress.loaded.toLocaleString()} of ${state.zenProgress.total.toLocaleString()} records`
        : 'Opening your Zen spaces…'
    }}</span>
    <progress
      aria-label="Loading Zen spaces"
      :max="state.zenProgress?.total || undefined"
      :value="state.zenProgress?.total ? state.zenProgress.loaded : undefined"
    />
  </div>
</template>
<style scoped>
.zen-progress {
  display: grid;
  gap: 12px;
  padding: 12px 9px 18px;
  font:
    500 14px/1.5 system-ui,
    sans-serif;
}
.zen-progress progress {
  width: 100%;
  height: 5px;
  accent-color: var(--accent);
}
</style>
