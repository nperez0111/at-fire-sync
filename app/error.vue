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
  <main class="sheet">
    <h1>{{ title }}</h1>
    <p v-if="error.status === 429">Too many attempts. Try again in a minute.</p>
    <p v-else-if="error.status === 403">Sign in again to continue.</p>
    <p v-else-if="error.status >= 500">
      The service is temporarily unavailable. Try again shortly.
    </p>
    <p>HTTP {{ error.status }}</p>
    <a href="/signin">Sign in</a> · <a href="/setup">Setup guide</a>
  </main>
</template>
