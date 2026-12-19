<script setup lang="ts">
import type { ConnectPage } from '../../shared/auth'
import { post } from '../../src/client/form.js'
import Verify from '../components/Verify.vue'

const page = await usePageData<ConnectPage>('/api/connect')
if (import.meta.server && page.unavailable) {
  const event = useRequestEvent()
  if (event) {
    event.res.status = page.status
    event.res.headers.set('retry-after', '10')
  }
}
const draftKey = ref<string>()
const failed = ref(false)
let active = true
function leave() {
  active = false
  draftKey.value = undefined
}
function restore(event: PageTransitionEvent) {
  if (event.persisted) location.reload()
}
onMounted(async () => {
  if (page.unavailable) return
  window.addEventListener('pagehide', leave)
  window.addEventListener('pageshow', restore)
  if (page.linked) return
  try {
    const draft = await post('/api/connect', {})
    if (!active) return
    if (!draft.draftKey) throw Error()
    draftKey.value = draft.draftKey
  } catch {
    if (active) failed.value = true
  }
})
onBeforeUnmount(() => {
  leave()
  window.removeEventListener('pagehide', leave)
  window.removeEventListener('pageshow', restore)
})
</script>

<template>
  <section v-if="page.unavailable" class="sheet">
    <h1>Could not check your Firefox Space</h1>
    <p>We couldn’t tell whether you already have a recovery key. Keep your saved key.</p>
    <a href="/connect">Try again</a> or <a href="/signin">sign in again</a> and allow access to your
    Firefox Space.
  </section>
  <Verify
    v-else-if="page.linked || draftKey"
    :username="page.username"
    :linked="page.linked"
    :reset="page.reset"
    :binding="page.binding"
    :draft-key="draftKey"
  />
  <div v-else class="af-setup" :data-account-binding="page.binding">
    <p v-if="failed" role="alert">
      Couldn’t load your setup key. Keep any saved key and <a href="/connect">try again</a>.
    </p>
    <p v-else role="status">Preparing your recovery key…</p>
    <noscript>Turn on JavaScript to connect Firefox.</noscript>
  </div>
</template>
