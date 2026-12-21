<script setup lang="ts">
import { ref } from 'vue'
import { isZenImage } from '../../../src/client/zen'

defineProps<{ icon: string; fallback: string; tab?: boolean }>()
const failed = ref('')
</script>
<template>
  <span class="zen-icon" aria-hidden="true">
    <img
      v-if="tab && icon !== failed && isZenImage(icon)"
      :key="icon"
      :src="icon"
      alt=""
      width="18"
      height="18"
      @error="failed = icon"
    />
    <template v-else>{{
      icon && icon.length <= 16 && !/^data:/i.test(icon) ? icon : fallback
    }}</template>
  </span>
</template>
<style scoped>
.zen-icon {
  display: grid;
  place-items: center;
  width: 28px;
  flex: 0 0 28px;
  height: 28px;
  overflow: hidden;
}
.zen-icon img {
  object-fit: contain;
  filter: drop-shadow(0 0 1px light-dark(#0009, #fff4));
}
</style>
