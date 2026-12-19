<script setup lang="ts">
import { ref } from 'vue'
defineProps<{ icon: string; fallback: string }>()
const failed = ref<string>()
</script>
<template>
  <span class="zen-icon" aria-hidden="true"
    ><template v-if="icon.startsWith('data:image/')"
      ><img v-if="failed !== icon" alt="" :src="icon" @error="failed = icon" /><template v-else>{{
        fallback
      }}</template></template
    ><template v-else>{{ icon || fallback }}</template></span
  >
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
  width: 19px;
  height: 19px;
  object-fit: contain;
}
</style>
