<script setup lang="ts">
import type { NuxtError } from '#app'

const { error } = defineProps<{ error: NuxtError }>()
const title = error.status === 404 ? 'Page not found' : 'Could not open this page'
if (import.meta.server) {
  // Nuxt's routing error repeats the request query in its URL, message and data.
  // Hydration only needs the public error and the path without its query.
  const { payload } = useNuxtApp()
  payload.path = payload.path?.split('?')[0]
  payload.error = createError({ status: error.status, statusText: title })
}
useHead({ title: `${title} · AT Fire Sync` })
</script>

<template>
  <div v-if="error.status === 404" class="space">
    <SiteHeader path="" />
    <main id="main" tabindex="-1">
      <img src="/illustrations/404.svg" width="600" height="250" alt="404" />
      <h1>{{ title }}</h1>
      <p>Check the address or head back to AT Fire Sync.</p>
      <a class="pill primary" href="/">
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M18 10H2m7-7-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" />
        </svg>
        Back to home
      </a>
    </main>
  </div>
  <main v-else class="sheet">
    <div class="eyebrow">AT Fire Sync · HTTP {{ error.status }}</div>
    <h1>{{ title }}</h1>
    <p v-if="error.status === 429">Too many attempts. Try again in a minute.</p>
    <p v-else-if="error.status === 403">Sign in again to continue.</p>
    <p v-else-if="error.status >= 500">
      The service is temporarily unavailable. Try again shortly.
    </p>
    <p v-else>Check the address or head back to AT Fire Sync.</p>
    <nav aria-label="Next steps">
      <a v-if="error.status === 403" class="pill primary" href="/signin">Sign in</a>
      <a href="/" :class="{ 'pill primary': error.status !== 403 }">Back to home</a>
      <a v-if="error.status !== 403" href="/signin">Sign in</a>
      <a href="/setup">Setup guide</a>
    </nav>
  </main>
</template>

<style scoped>
.sheet h1 {
  font-size: clamp(2rem, 5vw, 3rem);
  text-wrap: balance;
}
.sheet nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1.25rem;
  align-items: center;
}
.sheet nav a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}
@media (max-width: 32rem) {
  .sheet nav .primary {
    width: 100%;
  }
}
.space {
  color-scheme: dark;
  color: var(--ink);
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  position: relative;
  isolation: isolate;
  background:
    radial-gradient(ellipse at 50% 40%, #242e5e80, transparent 48%),
    radial-gradient(ellipse at 0% 85%, #28205670, transparent 50%),
    radial-gradient(ellipse at 105% 15%, #16386566, transparent 46%), #080e24;
}
.space::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  mask-image: radial-gradient(ellipse 20rem 12rem at 50% 65%, transparent, black);
  background: url('/illustrations/stars.svg') center top;
}
.space main::before,
.space main::after {
  content: '';
  position: absolute;
  width: 14px;
  height: 18px;
  background: #dce8ff;
  clip-path: polygon(50% 0, 60% 42%, 100% 50%, 60% 58%, 50% 100%, 40% 58%, 0 50%, 40% 42%);
  opacity: 0.6;
}
.space main::before {
  left: 13%;
  top: 22%;
}
.space main::after {
  right: 6%;
  bottom: 38%;
  transform: scale(0.7);
}
@media (max-width: 56rem) {
  .space main::before {
    top: 0.5rem;
  }
  .space main::after {
    bottom: 1rem;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .space main::before {
    animation: twinkle 3s ease-in-out infinite alternate;
  }
  .space main::after {
    animation: twinkle 4.7s ease-in-out infinite alternate-reverse;
  }
}
@keyframes twinkle {
  from {
    opacity: 0.5;
  }
  to {
    opacity: 1;
  }
}
.space main {
  position: relative;
  text-align: center;
  margin: auto;
  width: 90%;
  padding-block: 2rem clamp(3rem, 14vh, 10rem);
}
.space img {
  display: block;
  width: min(100%, 32rem, 68vh);
  height: auto;
  margin: 0 auto clamp(1rem, 3vh, 2rem);
}
.space h1 {
  font-size: clamp(2.2rem, 6vw, 4.25rem);
  font-weight: 720;
  text-wrap: balance;
}
.space p {
  margin: 1rem auto 1.8rem;
  color: var(--muted);
  font-size: clamp(1rem, 2vw, 1.16rem);
  text-wrap: balance;
}
</style>
