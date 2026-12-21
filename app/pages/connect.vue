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
    <div class="eyebrow"><img src="/mark.svg" width="36" height="36" alt="" /> Firefox setup</div>
    <h1>Could not check your Firefox Space</h1>
    <p>
      We couldn’t tell whether you already have a recovery key.
      <strong>Keep any saved key.</strong> Signing in again can’t recover a lost key.
    </p>
    <a class="pill primary" href="/connect">Try again</a>
    <p>
      If this keeps happening, restart sign-in from Firefox on this device and allow access to your
      Firefox Space. <a href="/setup">Check your device’s setup steps</a>.
    </p>
  </section>
  <Verify
    v-else-if="page.linked || draftKey"
    :username="page.username"
    :linked="page.linked"
    :reset="page.reset"
    :binding="page.binding"
    :draft-key="draftKey"
  />
  <section v-else class="sheet" :data-account-binding="page.binding">
    <div class="eyebrow"><img src="/mark.svg" width="36" height="36" alt="" /> Firefox setup</div>
    <h1>Connect Firefox</h1>
    <p>Signed in as <strong>{{ page.username }}</strong></p>
    <p v-if="failed" role="alert">
      We couldn’t prepare your recovery key. <strong>Keep any saved key.</strong>
      Check that you’re using the right account and server before trying again.
    </p>
    <p v-else role="status">Preparing your recovery key…</p>
    <a v-if="failed" class="pill primary" href="/connect">Try again</a>
    <p v-if="failed"><a href="/setup">Check your Firefox setup</a></p>
    <noscript>Turn on JavaScript to connect Firefox.</noscript>
  </section>
</template>

<style scoped>
.sheet {
  margin-top: clamp(1.25rem, 4vw, 3.5rem);
  overflow-wrap: anywhere;
}
.sheet h1 + p,
[role='alert'] {
  padding: 0.85rem 1rem;
  background: var(--panel);
  border-inline-start: 3px solid var(--action-primary);
}
h1 {
  font-size: clamp(2rem, 4vw, 3rem);
  text-wrap: balance;
}
strong {
  color: var(--ink);
}
</style>
