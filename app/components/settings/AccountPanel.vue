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
      <div class="row identity">
        <div>
          <p v-if="handle" class="provider">Atmosphere account</p>
          <h2 class="handle">
            <bdi>{{ handle ? `@${handle.replace(/^@/, '')}` : 'Atmosphere account' }}</bdi>
          </h2>
          <details class="identifier">
            <summary>
              Account ID (DID)
              <span v-if="!handle">…{{ account.did.slice(-8) }}</span>
            </summary>
            <code>{{ account.did }}</code>
          </details>
        </div>
        <span v-if="account.linked" class="linked">Firefox linked</span>
        <a v-else-if="showSetup" class="setup" href="/setup">Set up Firefox Sync</a>
      </div>
      <nav aria-label="Account sections">
        <a v-if="showSecurity" href="#security">Security</a>
        <a href="#data">Data</a>
        <a href="#reset">Reset &amp; deletion</a>
      </nav>
    </section>
    <section v-if="showSecurity" id="security" tabindex="-1">
      <div class="row">
        <div>
          <h2>Security</h2>
          <p>Manage passkeys, check your recovery key or download a backup.</p>
        </div>
        <a class="pill" href="/settings/recovery">Passkeys &amp; recovery</a>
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
    <section id="reset" tabindex="-1" class="danger">
      <h2>Reset &amp; deletion</h2>
      <p>Back up your devices first. Both options require a new sign-in and confirmation.</p>
      <div class="row">
        <div>
          <h3>Reset Sync</h3>
          <p>
            Keep your account, erase synced data and passkey backups from your Space, and disconnect
            every device.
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
nav {
  display: flex;
  margin: 12px 0 -8px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  gap: 4px;
  font-weight: 600;
  font-size: 14px;
}
nav a {
  display: flex;
  justify-content: center;
  flex: 1 1 auto;
  align-items: center;
  text-align: center;
  text-wrap: balance;
  min-height: 44px;
  border-radius: 10px;
  color: var(--accent);
  text-decoration: none;
}
nav a:last-child {
  color: var(--muted);
}
nav a:is(:hover, :focus-visible) {
  background: var(--soft);
  text-decoration: underline;
}
[tabindex='-1']:focus {
  outline: none;
}
section {
  scroll-margin-top: 1rem;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: clamp(16px, 2vw, 24px);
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
  gap: 0 1rem;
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
.identifier {
  color: var(--muted);
  font-size: 14px;
}
.identifier summary {
  display: flex;
  align-items: center;
  gap: 8px;
  list-style: none;
  cursor: pointer;
  padding-block: 10px;
  min-height: 44px;
  width: fit-content;
}
.identifier summary::-webkit-details-marker {
  display: none;
}
.identifier summary::after {
  content: '';
  width: 7px;
  height: 7px;
  flex: none;
  border-right: 2px solid;
  border-bottom: 2px solid;
  transform: translateY(-2px) rotate(45deg);
}
.identifier[open] summary::after {
  transform: translateY(2px) rotate(225deg);
}
.identifier summary:is(:hover, :focus-visible) {
  color: var(--accent);
}
.identifier code {
  display: block;
  background: var(--field);
  border-radius: 8px;
  padding: 10px;
  font-size: 13px;
  user-select: all;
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
  font-size: 18px;
}
.danger > p {
  margin-bottom: 1rem;
}
.danger a {
  font-size: 14px;
  background: var(--soft);
  border-color: transparent;
}
.danger a:is(:hover, :focus-visible) {
  border-color: var(--error);
  color: var(--error);
}
</style>
