<script setup lang="ts">
defineProps<{ destructive?: boolean; submit?: string; disabled?: boolean }>()
const { actions } = useLibrary()
</script>
<template>
  <div class="editor-actions">
    <button type="button" :autofocus="destructive" @click="actions.close()">Cancel</button>
    <button v-if="submit" class="primary" type="submit" :disabled="disabled">{{ submit }}</button>
    <slot v-else />
  </div>
</template>
<style scoped>
#library .editor-actions {
  position: sticky;
  bottom: 0;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-inline: calc(-1 * var(--gutter));
  padding: 14px var(--gutter);
  background: var(--paper);
  border-top: 1px solid var(--hairline, var(--line));
}

#library .bookmark-editor .editor-actions :deep(button) {
  min-width: 88px;
  margin: 0;
  border-radius: 9px;
}

#library .editor-actions :deep(button.danger) {
  background: var(--error);
  color: var(--inverse);
  border-color: transparent;
}

@media (hover: hover) {
  #library .editor-actions :deep(button.danger:enabled:hover) {
    background: color-mix(in srgb, var(--error) 85%, var(--ink));
  }
}

@media (max-width: 780px), (pointer: coarse) {
  #library .editor-actions {
    padding-block: 10px max(10px, env(safe-area-inset-bottom));
  }

  #library .editor-actions :deep(button) {
    flex: 1;
  }
}
</style>
