<template>
  <div class="account-actions">
    <slot />
  </div>
</template>

<style scoped>
.account-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.account-actions > :slotted(.pill) {
  min-height: 48px;
  padding: 10px 18px;
  white-space: normal;
  text-align: center;
  overflow-wrap: anywhere;
  font-size: 16px;
}
@media (max-width: 540px) {
  .account-actions {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
