<script setup lang="ts">
defineProps<{ label: string }>()
</script>

<template>
  <div>
    <label for="confirm">Type DELETE to confirm. This cannot be undone.</label>
    <input
      id="confirm"
      name="confirm"
      required
      pattern="DELETE"
      autocomplete="off"
      spellcheck="false"
    />
    <button class="pill primary destructive">{{ label }}</button>
    <button name="cancel" value="yes" formnovalidate>Cancel</button>
  </div>
</template>

<style scoped>
.pill.primary.destructive {
  background: #ad2438;
  color: white;
  white-space: normal;
  margin: 0 16px 12px 0;
}
.pill.primary.destructive:hover {
  background: #90192c;
}
</style>
