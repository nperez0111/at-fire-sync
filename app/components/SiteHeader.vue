<script setup lang="ts">
import SiteBrand from './SiteBrand.vue'

const props = defineProps<{ path: string }>()
const signedIn = useState('navigation-session', () => false)
const session = useRequestEvent()?.context.navigationSession as (() => Promise<boolean>) | undefined
if (session) {
  onServerPrefetch(async () => {
    signedIn.value = await session().catch(() => false)
  })
}

function current(href: string) {
  if (props.path === href) return 'page'
  if (props.path.startsWith(`${href}/`)) return 'location'
  return undefined
}
</script>

<template>
  <header class="mast wrap">
    <SiteBrand class="home" :aria-current="current('/')" />
    <nav aria-label="Main">
      <a href="/setup" :aria-current="current('/setup')">Setup</a>
      <a href="/privacy" :aria-current="current('/privacy')">Privacy</a>
      <a v-if="signedIn" href="/settings" class="account">Dashboard</a>
      <a v-else href="/signin" class="account" :aria-current="current('/signin')">Log in</a>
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
nav a[aria-current] {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 0.38em;
}
.account {
  padding-inline: 1.12em;
  border: 1px solid var(--line);
  border-radius: 100px;
  background: var(--panel);
  font-weight: 650;
}
.account[aria-current] {
  background: var(--soft);
  border-color: currentColor;
  text-decoration: none;
}
@media (hover: hover) {
  nav a:hover {
    color: var(--accent);
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 0.38em;
  }
  .account:hover {
    background: var(--soft);
    border-color: currentColor;
    text-decoration: none;
  }
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  nav a {
    transition:
      color var(--motion-fast) var(--motion-ease),
      background-color var(--motion-fast) var(--motion-ease),
      border-color var(--motion-fast) var(--motion-ease);
  }
}
@media (max-width: 46rem) {
  .mast {
    gap: 0.5rem;
    padding-block: 0.5rem;
    border-bottom: 1px solid var(--line);
  }
  nav {
    font-size: clamp(0.875rem, 3.7vw, 0.95rem);
    gap: 0 3.5vw;
  }
  .account {
    padding-inline: 0.6em;
  }
}
@media (max-width: 30rem) {
  .home {
    width: 44px;
    justify-content: center;
  }
  .home :deep(span) {
    display: none;
  }
}
</style>
