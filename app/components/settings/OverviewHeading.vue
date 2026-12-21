<script setup lang="ts">
import Icon from '../library/Icon.vue'

defineProps<{ href: string; label: string }>()
</script>

<template>
  <h2 class="overview-heading">
    <a :href="href" :aria-label="label"><slot /><Icon name="next" /></a>
  </h2>
</template>

<style scoped>
.overview-heading {
  margin: 0;
  font-size: 20px;
  letter-spacing: -0.025em;
  display: flex;
}
.overview-heading a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  margin-block: -7px;
  font-weight: 680;
  border-radius: 6px;
  color: var(--ink);
  text-decoration: none;
}
svg {
  fill: none;
  stroke: currentColor;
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
.overview-heading a:active {
  background: var(--soft);
}
@media (prefers-reduced-motion: no-preference) {
  a,
  svg {
    transition:
      color 140ms ease-out,
      translate 160ms ease-out,
      background-color 140ms ease-out;
  }
  a:is(:hover, :focus-visible) svg {
    translate: 2px 0;
  }
  a:active svg {
    translate: 0;
  }
}
</style>
