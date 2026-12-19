<script setup lang="ts">
const props = defineProps<{ path: string }>()

function current(href: string) {
  if (props.path === href) return 'page'
  if (props.path.startsWith(`${href}/`)) return 'location'
  return undefined
}
</script>

<template>
  <header class="mast wrap">
    <SiteBrand :aria-current="current('/')" />
    <nav aria-label="Main">
      <a href="/setup" :aria-current="current('/setup')">Setup</a>
      <a href="/privacy" :aria-current="current('/privacy')">Privacy</a>
      <a href="/bookmarks">Bookmarks</a>
      <a href="/settings" class="account" :aria-current="current('/settings')">
        Account
        <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true">
          <path d="M4 16 16 4M5 4h11v11" />
        </svg>
      </a>
    </nav>
  </header>
</template>

<style scoped>
.mast,
nav,
nav a {
  display: flex;
  align-items: center;
}
.mast,
nav {
  justify-content: space-between;
  flex-wrap: wrap;
}
.mast {
  padding-block: clamp(12px, 3vw, 26px);
  gap: 0.5rem 1rem;
}
nav {
  gap: 0 clamp(1rem, 3vw, 2rem);
  font-size: 0.95rem;
  font-weight: 560;
}
nav a {
  color: var(--ink);
  text-decoration: none;
  min-height: 44px;
}
nav a:is(:hover, [aria-current]) {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 0.38em;
}
.account {
  gap: 0.5em;
  padding-inline: 1.12em;
  border: 1px solid var(--line);
  border-radius: 100px;
  background: var(--panel);
  font-weight: 650;
}
.account:is(:hover, [aria-current]) {
  background: var(--soft);
  border-color: currentColor;
  text-decoration: none;
}
svg {
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  fill: none;
}
@media (max-width: 42rem) {
  .mast {
    justify-content: center;
  }
  nav {
    width: 100%;
    font-size: clamp(0.82rem, 3.8vw, 0.95rem);
    gap: 0 0.4em;
  }
  .account {
    padding-inline: 0.75em;
  }
}
@media (max-width: 23rem) {
  svg {
    display: none;
  }
}
</style>
