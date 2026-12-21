<script setup lang="ts">
import { preview, previewPath } from '../../src/ui/previews'
import { workspaceSection } from '../components/workspace/routes'

// Bookmarks and Zen share a document. Only allowlisted paths enter the head,
// even when Firefox passes credentials or pairing state in the URL.
const route = useRoute()
const path = computed(() => previewPath(route.path))
const workspace = workspaceSection(route.path)
const origin = useRuntimeConfig().public.origin || useRequestURL().origin
const card = computed(() => preview(path.value))
const canonical = computed(() => new URL(path.value, origin).href)
const artwork = computed(() => new URL(card.value.image, origin).href)

useHead(() => ({
  meta: [{ name: 'color-scheme', content: 'light dark' }],
  link: [
    { rel: 'manifest', href: '/manifest.webmanifest' },
    { rel: 'icon', href: '/mark.svg', type: 'image/svg+xml' },
    { rel: 'apple-touch-icon', href: '/icon-192.png' },
    {
      rel: 'preload',
      href: '/allo-latin.woff2',
      as: 'font',
      type: 'font/woff2',
      crossorigin: 'anonymous',
    },
    ...(path.value === '/' ? [{ rel: 'preload', href: '/flight.svg', as: 'image' } as const] : []),
    ...(path.value ? [{ rel: 'canonical', href: canonical.value } as const] : []),
  ],
}))
useSeoMeta({
  title: () => (path.value ? card.value.label : 'AT Fire Sync'),
  description: () => (path.value ? card.value.description : undefined),
  robots: () => (card.value.indexable ? undefined : 'noindex,nofollow'),
})
if (path.value) {
  useSeoMeta({
    ogType: 'website',
    ogSiteName: 'AT Fire Sync',
    ogTitle: () => card.value.label,
    ogUrl: () => canonical.value,
    ogDescription: () => card.value.description,
    ogImage: () => artwork.value,
    ogImageType: 'image/png',
    ogImageWidth: 1200,
    ogImageHeight: 630,
    ogImageAlt: () => card.value.imageAlt,
  })
}
</script>

<template>
  <div :class="workspace ? 'workspace-viewport' : 'site'">
    <slot v-if="workspace" />
    <template v-else>
      <a class="skip" href="#main">Skip to content</a>
      <SiteHeader :path="path" />
      <main id="main" tabindex="-1">
        <slot />
      </main>
      <SiteFooter />
    </template>
  </div>
</template>

<style scoped>
.workspace-viewport {
  min-height: 100dvh;
}
.site {
  min-height: 100svh;
  display: flex;
  flex-direction: column;
}
main {
  flex: 1;
  overflow-wrap: anywhere;
}
main:focus-visible {
  outline-offset: -3px;
}
.skip {
  position: absolute;
  top: 0.5rem;
  left: 0.5rem;
  transform: translateY(-150%);
  background: var(--paper);
  padding: 0.75rem 1rem;
  border-radius: 0.6rem;
  z-index: 10;
}
.skip:focus {
  transform: none;
}
</style>
