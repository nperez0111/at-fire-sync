<script setup lang="ts">
import { preview, previewPath } from '../../src/ui/previews'

// Each link loads a fresh document. Only allowlisted paths enter the head,
// even when Firefox passes credentials or pairing state in the URL.
const path = previewPath(useRoute().path)
const library = path === '/bookmarks'
const origin = useRuntimeConfig().public.origin || useRequestURL().origin
const { label, description, image, imageAlt, indexable } = preview(path)
const canonical = new URL(path, origin).href
const artwork = new URL(image, origin).href

useHead({
  meta: [{ name: 'color-scheme', content: 'light dark' }],
  link: [
    { rel: 'icon', href: '/mark.svg', type: 'image/svg+xml' },
    {
      rel: 'preload',
      href: '/allo-latin.woff2',
      as: 'font',
      type: 'font/woff2',
      crossorigin: 'anonymous',
    },
    ...(path === '/' ? [{ rel: 'preload', href: '/flight.svg', as: 'image' } as const] : []),
    ...(path ? [{ rel: 'canonical', href: canonical } as const] : []),
  ],
})
useSeoMeta({
  title: path ? label : 'AT Fire Sync',
  description: path ? description : undefined,
  robots: indexable ? undefined : 'noindex,nofollow',
})
if (path) {
  useSeoMeta({
    ogType: 'website',
    ogSiteName: 'AT Fire Sync',
    ogTitle: label,
    ogUrl: canonical,
    ogDescription: description,
    ogImage: artwork,
    ogImageType: 'image/png',
    ogImageWidth: 1200,
    ogImageHeight: 630,
    ogImageAlt: imageAlt,
    twitterCard: 'summary_large_image',
    twitterTitle: label,
    twitterDescription: description,
    twitterImage: artwork,
    twitterImageAlt: imageAlt,
  })
}
</script>

<template>
  <div :class="library ? 'library-viewport' : 'site'">
    <slot v-if="library" />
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
.library-viewport {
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
