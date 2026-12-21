<script setup lang="ts">
import Icon from '../library/Icon.vue'

defineProps<{ href: string; label: string; compact?: boolean }>()
</script>

<template>
  <h2 class="overview-heading" :class="{ compact }">
    <a :href="href" :aria-label="label"><slot /><Icon name="next" /></a>
  </h2>
</template>

<style scoped>
.overview-heading {
  margin: 0;
  font-size: 20px;
}
.overview-heading a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  border-radius: 6px;
  color: var(--ink);
  text-decoration: none;
}
svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  color: var(--accent);
}
.compact a {
  margin-block: -7px;
}
.overview-heading:not(.compact) {
  letter-spacing: -0.025em;
}
.overview-heading:not(.compact) a {
  font-weight: 680;
}
.overview-heading:not(.compact) svg {
  width: 18px;
  height: 18px;
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--muted);
}
.overview-heading a:is(:hover, :focus-visible) {
  color: var(--accent);
  text-decoration: underline;
}
.overview-heading a:is(:hover, :focus-visible) svg {
  color: inherit;
}
.overview-heading a:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}
</style>
