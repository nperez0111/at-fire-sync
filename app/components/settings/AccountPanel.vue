<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import type { AccountPageData } from '../../../shared/settings'
import { needsFirefoxSetup } from '../../../src/client/overview'
import { useWorkspaceSummary } from '../../composables/useWorkspaceSummary'
import AccountData from './AccountData.vue'

const { account } = defineProps<{ account: AccountPageData }>()
const { status, loading, retry } = useWorkspaceSummary(() => account)
const handle = computed(() =>
  account.name.includes('.') && !account.name.startsWith('did:') ? account.name : undefined,
)
const showSecurity = computed(() => account.linked)
const showSetup = computed(
  () =>
    needsFirefoxSetup(account.linked, status.value) ||
    (!account.linked && status.value.collections !== undefined),
)

// The server-rendered rail above Account becomes a compact header on mobile.
// Native fragment scrolling can happen before that shift or before totals arrive.
let frame = 0
const alignment = new AbortController()
function stopAligning() {
  cancelAnimationFrame(frame)
  alignment.abort()
}
onMounted(() => {
  const hash = location.hash
  if (!['#data', '#security', '#reset'].includes(hash)) return
  for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'hashchange'])
    window.addEventListener(event, stopAligning, { signal: alignment.signal })

  function align() {
    if (alignment.signal.aborted) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (location.hash !== hash) return stopAligning()
      const target = document.getElementById(hash.slice(1))
      if (target) {
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'start' })
      }
      if (!loading.value) stopAligning()
    })
  }
  align()
  watch(loading, align, { flush: 'post' })
})
onBeforeUnmount(stopAligning)
</script>

<template>
  <div class="account">
    <h1>Account</h1>
    <section :id="!showSecurity && showSetup ? 'security' : undefined" tabindex="-1">
      <p v-if="handle" class="provider">Atmosphere account</p>
      <div class="identity">
        <h2 class="handle">
          <bdi>{{ handle ? `@${handle.replace(/^@/, '')}` : 'Atmosphere account' }}</bdi>
        </h2>
        <span v-if="account.linked" class="linked">Firefox linked</span>
        <a v-else-if="showSetup" class="setup" href="/setup">Set up Firefox Sync</a>
      </div>
    </section>
    <section v-if="showSecurity" id="security" tabindex="-1">
      <div class="row">
        <div>
          <h2>Security</h2>
          <p>Manage passkeys, check your recovery key or download a backup.</p>
        </div>
        <a class="pill primary" href="/settings/recovery">Passkeys &amp; recovery</a>
      </div>
      <div class="row">
        <div>
          <h3>Device access</h3>
          <p>Rename or disconnect Firefox devices on this server.</p>
        </div>
        <a class="pill" href="/settings/clients">Manage devices</a>
      </div>
    </section>
    <section id="data" tabindex="-1">
      <h2 :id="!showSecurity && !showSetup ? 'security' : undefined" tabindex="-1">Data</h2>
      <AccountData :linked="account.linked" :status="status" :loading="loading" @retry="retry" />
    </section>
    <div class="reset-area">
      <section id="reset" tabindex="-1" class="danger">
        <h2>Reset &amp; deletion</h2>
        <a class="recover" href="/settings/recovery">Lost your key? Check recovery options first</a>
        <p>Back up your devices first. Both options require a new sign-in and confirmation.</p>
        <div class="row">
          <div>
            <h3>Reset Sync</h3>
            <p>
              Keep your account, erase synced data and passkey backups from your Space, and
              disconnect every device.
            </p>
          </div>
          <a class="pill" href="/reset">Review Sync reset</a>
        </div>
        <div class="row">
          <div>
            <h3>Delete your AT Fire Sync account</h3>
            <p>
              Remove your account from this server and choose whether to keep your Sync data. Your
              Atmosphere account stays active.
            </p>
          </div>
          <a class="pill" href="/settings/delete">Review account deletion</a>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.account {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: clamp(16px, 1.6vw, 22px);
  width: min(100%, 56rem);
  margin-inline: auto;
  padding: clamp(14px, 2.4vw, 32px);
  overflow-wrap: anywhere;
  font: 15px/1.45 var(--sans);
}
h1 {
  font-size: clamp(26px, 3vw, 36px);
}
@media (max-width: 780px) {
  .mobile-header ~ main .account h1 {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
[tabindex='-1']:focus {
  outline: none;
}
section,
h2[id] {
  scroll-margin-top: 1rem;
}
section {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: clamp(16px, 2vw, 24px);
}
section:target,
section:has(> h2:target) {
  border-color: var(--accent);
  box-shadow: inset 4px 0 var(--accent);
}
section:focus-visible {
  border-color: var(--focus);
}
h2 {
  font-size: 20px;
  margin-bottom: 0.6rem;
}
h3 {
  font-size: 1rem;
  letter-spacing: -0.02em;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.7rem;
}
.row > div {
  flex: 1 1 18rem;
  min-width: 0;
}
.row + .row {
  margin-top: 0.9rem;
  padding-top: 0.9rem;
  border-top: 1px solid var(--line);
}
p {
  margin-top: 0.2rem;
  color: var(--muted);
}
.identity {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px 1rem;
}
.provider {
  margin: 0 0 3px;
  font-size: 14px;
}
.handle {
  margin: 0;
  font-size: clamp(21px, 2vw, 25px);
  letter-spacing: -0.025em;
  line-height: 1.3;
}
.setup {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 14px;
  font-weight: 600;
}
.pill {
  min-height: 44px;
  padding: 10px 16px;
  text-align: center;
  border-color: var(--border);
}
.linked {
  font-weight: 650;
  background: var(--soft);
  color: var(--accent);
  border-radius: 2rem;
  font-size: 0.8rem;
  padding: 0.25rem 0.75rem;
}
.danger {
  background: var(--paper);
}
.danger h2 {
  margin: 0;
  font-size: 18px;
}
/* Leave room for the last fragment to align even on tall screens. */
.reset-area:has(.danger:target) {
  min-height: calc(100dvh - 2rem);
}
.danger > p {
  margin-bottom: 1rem;
}
.recover {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-weight: 600;
  text-underline-offset: 3px;
}
.danger .pill {
  font-size: 14px;
  background: var(--soft);
  border-color: transparent;
}
.danger .pill:is(:hover, :focus-visible) {
  border-color: var(--border);
}
@media (prefers-reduced-motion: no-preference) {
  section,
  .danger .pill {
    transition:
      border-color 160ms ease-out,
      box-shadow 160ms ease-out;
  }
}
@media (max-width: 540px) {
  .account {
    gap: 12px;
  }
  .account > section:first-of-type {
    padding: 12px 14px;
  }
  .provider {
    position: absolute;
    clip-path: inset(50%);
  }
  .identity {
    column-gap: 6px;
  }
  .handle {
    font-size: 18px;
  }
  .row .pill {
    width: 100%;
    white-space: normal;
  }
}
</style>
