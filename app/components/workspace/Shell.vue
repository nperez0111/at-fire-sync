<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Router } from 'vue-router'
import type { WorkspaceProfile } from '../../../shared/workspace'
import { provideBrowserTrust } from '../../composables/useBrowserTrust'
import { provideWorkspaceSummary } from '../../composables/useWorkspaceSummary'
import type { SyncStatus } from '../../../shared/settings'
import SiteTheme from '../SiteTheme.vue'
import Icon from '../library/Icon.vue'
import { workspaceLocation, workspaceNavigation } from './routes'
import { focusSection, requestSectionFocus } from './section-focus'

const props = defineProps<{
  did: string
  status?: SyncStatus
  name?: string
  binding?: string
  continuityBinding?: string
  trustBinding?: string
  keyId?: string
  unlockMode?: 'temporary' | 'trusted'
}>()
const emit = defineEmits<{ bookmarkRoot: []; libraryView: [view: 'bookmarks' | 'zen'] }>()
const route = useRoute()
const active = computed(() => workspaceLocation(route.path))
const section = computed(() => active.value?.section)
// Only these workspace pages allow a native POST before hydration.
const signOutReady = ref(/^\/settings\/(?:account|clients)\/*$/i.test(route.path))

const profile = ref<WorkspaceProfile>()
function discardAvatar(event: Event) {
  const image = event.target as HTMLImageElement
  if (profile.value && profile.value.avatar === image.getAttribute('src'))
    profile.value.avatar = undefined
}
const handle = computed(() => {
  const name = (profile.value?.name || props.name)?.trim().replace(/^@/, '')
  return name && !/[\s:@]/.test(name) ? `@${name}` : undefined
})
const initials = computed(() =>
  handle.value
    ?.slice(1)
    .split('.')[0]
    ?.match(/[^-]+/g)
    ?.slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase(),
)

onMounted(() => {
  watch(
    [() => props.did, () => props.binding],
    async ([, binding], _, cleanup) => {
      profile.value = undefined
      if (!binding) return
      const controller = new AbortController()
      cleanup(() => controller.abort())
      try {
        const response = await fetch('/api/workspace/profile', {
          headers: { 'x-account-binding': binding },
          signal: controller.signal,
        })
        if (!response.ok) return
        const result: WorkspaceProfile = await response.json()
        if (controller.signal.aborted) return
        profile.value = {
          name: typeof result.name === 'string' ? result.name : undefined,
          avatar:
            typeof result.avatar === 'string' && /^\/[^/\\]/.test(result.avatar)
              ? result.avatar
              : undefined,
        }
      } catch {
        // The signed-in account remains usable when its public profile is unavailable.
      }
    },
    { immediate: true },
  )
})

const beginNavigation = workspaceNavigation()
const main = ref<HTMLElement>()
function enterSection() {
  if (main.value) focusSection(main.value, route.path)
}
onMounted(enterSection)
// Bookmarks and Zen share a mounted shell.
watch(() => route.path, enterSection, { flush: 'post' })

function isLibrary(path: string) {
  return path === '/bookmarks' || path === '/zen'
}

function navigate(event: MouseEvent, href: string, router?: Router) {
  const push = beginNavigation(event, href)
  if (!push) return
  closeMenu()
  requestSectionFocus(href !== section.value && workspaceLocation(href) ? href : undefined)
  // Section highlighting also covers clients and inspectors. Only the exact
  // pages with the scoped loader can cross this boundary in the same document.
  const link = currentLink.value
  if (!link || active.value?.current !== 'page') return
  const path = link.href
  if (path === '/bookmarks' && Object.hasOwn(route.query ?? {}, 'demo')) return
  if (
    router &&
    props.did &&
    props.binding &&
    ((path === '/settings' && isLibrary(href)) || (isLibrary(path) && href === '/settings'))
  )
    return push(router)
  if (!props.unlockMode) return
  if (path === href && 'collection' in link) {
    // Reloading the active library would discard this tab's temporary unlock.
    event.preventDefault()
    if (href === '/bookmarks') emit('bookmarkRoot')
  } else if (props.binding && isLibrary(path) && isLibrary(href)) {
    event.preventDefault()
    emit('libraryView', href === '/zen' ? 'zen' : 'bookmarks')
  }
}

const links = [
  {
    href: '/settings',
    label: 'Overview',
    path: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  },
  { href: '/bookmarks', collection: 'bookmarks', label: 'Bookmarks', icon: 'all' },
  { href: '/zen', collection: 'spaces', label: 'Zen Spaces', icon: 'live' },
  {
    href: '/history',
    collection: 'history',
    label: 'History',
    path: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  },
  {
    href: '/passwords',
    collection: 'passwords',
    label: 'Passwords',
    path: 'M14 13a6 6 0 1 0-3-3l-8 8v3h4v-3h3v-2zM17 7h.01',
  },
  {
    href: '/devices',
    collection: 'clients',
    label: 'Devices',
    path: 'M12 17H2V4h16v4M5 21h7M9 17v4M15 10h7v11h-7zM18 18h1',
  },
  {
    href: '/settings/account',
    label: 'Account',
    path: 'M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1',
  },
] as const
const currentLink = computed(() => links.find((link) => section.value === link.href))
const collections = provideWorkspaceSummary(() => props)
const destinations = computed(() =>
  links.filter((link) => {
    if (!('collection' in link) || collections.value?.[link.collection]) return true
    return section.value === link.href && !isLibrary(link.href)
  }),
)
const destination = computed(() => active.value?.title ?? currentLink.value?.label)
const mobile = ref(false)
const expanded = ref(false)
const trigger = ref<HTMLButtonElement>()
const rail = ref<HTMLElement>()
const closeButton = ref<HTMLButtonElement>()
let breakpoint: MediaQueryList

function openMenu() {
  if (!(rail.value instanceof HTMLDialogElement)) return
  rail.value.showModal()
  expanded.value = true
  closeButton.value?.focus()
  rail.value.querySelector('nav > a[aria-current]')?.scrollIntoView({ block: 'nearest' })
}

function visibleProfile() {
  return rail.value?.querySelector<HTMLElement>('#workspace-profile:popover-open')
}

function closeMenu() {
  if (!expanded.value || !(rail.value instanceof HTMLDialogElement)) return
  visibleProfile()?.hidePopover()
  rail.value.close()
  expanded.value = false
  trigger.value?.focus()
}

function wrapFocus(event: KeyboardEvent) {
  if (!expanded.value) return
  const popover = visibleProfile()
  const start = popover ? popover.querySelector<HTMLElement>('.manage') : closeButton.value
  const end = popover
    ? (popover.querySelector<HTMLElement>('button[type="submit"]:enabled') ??
      popover.querySelector<HTMLElement>('input:checked'))
    : rail.value?.querySelector<HTMLElement>('.identity')
  // Opening the popover can leave focus on its invoker until the first Tab.
  if (
    (!popover || popover.contains(event.target as Node)) &&
    event.target !== (event.shiftKey ? start : end)
  )
    return
  event.preventDefault()
  ;(event.shiftKey ? end : start)?.focus()
}

async function updateLayout() {
  if (mobile.value === breakpoint.matches) return
  const focused = document.activeElement
  const restore =
    rail.value?.contains(focused) || trigger.value?.closest('header')?.contains(focused)
  const inProfile = focused?.closest('#workspace-profile, .identity')
  closeMenu()
  mobile.value = breakpoint.matches
  if (!restore) return
  await nextTick()
  if (document.activeElement !== document.body) return
  const target =
    trigger.value ??
    rail.value?.querySelector<HTMLElement>(inProfile ? '.identity' : 'nav > a[aria-current]') ??
    rail.value?.querySelector<HTMLElement>('.brand')
  target?.focus()
}
onMounted(() => {
  breakpoint = window.matchMedia('(max-width: 780px)')
  updateLayout()
  breakpoint.addEventListener('change', updateLayout)
})
onUnmounted(() => breakpoint.removeEventListener('change', updateLayout))

const browser = provideBrowserTrust(() => props)
// A prior Shell may still be verifying Forget or waiting for logout. Hold
// back the new route's children (including automatic device reads) even on
// history traversal. The initiating view already has its own retry controls.
const waiting = ref(browser.revocation.value)
const canLock = computed(() => browser.saved.value || !!props.unlockMode)
const lockConfirmed = ref(false)
let confirmationTimer: ReturnType<typeof setTimeout> | undefined
function clearConfirmation() {
  clearTimeout(confirmationTimer)
  lockConfirmed.value = false
}
function confirmLock() {
  clearConfirmation()
  lockConfirmed.value = true
  confirmationTimer = setTimeout(clearConfirmation, 4500)
}
onUnmounted(clearConfirmation)
watch([() => props.binding, () => props.did], clearConfirmation)
watch([browser.saved, () => props.unlockMode], ([, mode], [, previousMode]) => {
  if (canLock.value) clearConfirmation()
  if (previousMode && !mode) closeMenu()
})
watch(
  browser.revocation,
  (entry, prior) => {
    if (entry) clearConfirmation()
    else if (
      prior?.action === 'forget' &&
      !prior.failure &&
      !prior.owner?.signal.aborted &&
      prior.did === props.did &&
      prior.binding === props.binding
    )
      confirmLock()
    if (!waiting.value) return
    // An accepted logout navigates away even if local cleanup timed out.
    // Never mount private children between that response and the redirect.
    if (!entry && prior?.action === 'sign-out' && !prior.failure) return
    waiting.value = entry
  },
  { flush: 'sync' },
)
const lockHint = 'Remove the saved key and cached data from this browser. Firefox keeps syncing.'
const lockFailure = 'Couldn’t lock Sync data. The saved key may still be available.'
const logoutAction = '/settings/logout'
const logoutFailure = 'Couldn’t sign out.'
const logout = ref<'idle' | 'pending' | 'failed'>('idle')
const busy = computed(() => logout.value === 'pending' || !!browser.pending.value)
const failure = ref<HTMLElement>()
watch(
  logout,
  (state) => {
    if (state !== 'failed') return
    visibleProfile()?.hidePopover()
    if (mobile.value && !expanded.value) openMenu()
    failure.value?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)

onMounted(() => {
  signOutReady.value = true
})

async function lock() {
  if (busy.value || !canLock.value) return
  if (expanded.value) closeMenu()
  else visibleProfile()?.hidePopover()
  // Let the entry panel take focus after the popover restores its invoker.
  if (!mobile.value && props.unlockMode && document.activeElement instanceof HTMLElement)
    document.activeElement.blur()
  if (browser.saved.value || props.unlockMode === 'trusted') await browser.forget()
  else if (await browser.lock()) confirmLock()
}

async function signOut() {
  if (busy.value) return
  logout.value = 'pending'
  const { binding } = props
  try {
    const removed = await browser.signOut(async () => {
      // The shared workspace CSP disables HTML forms. Logout returns a 303.
      const response = await fetch(logoutAction, {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ binding: binding ?? '' }),
      })
      if (response.type !== 'opaqueredirect' && !response.ok) throw new Error()
    })
    window.location.replace(removed ? '/' : '/#browser-cleanup')
    logout.value = 'idle'
  } catch {
    logout.value = waiting.value ? 'idle' : 'failed'
  }
}
</script>

<template>
  <div class="workspace" :data-account-binding="binding">
    <a class="skip" href="#main">Skip to content</a>
    <span v-if="canLock" id="workspace-lock-hint" class="sr-only">{{ lockHint }}</span>
    <header v-if="mobile" class="mobile-header" :class="{ overview: route.path === '/settings' }">
      <div>
        <img src="/mark.svg" width="34" height="34" alt="" />
        <span>AT Fire Sync<strong>{{ destination }}</strong></span>
      </div>
      <button
        ref="trigger"
        class="menu"
        type="button"
        aria-controls="workspace-menu"
        aria-haspopup="dialog"
        :aria-expanded="expanded"
        @click="openMenu"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18M3 12h18M3 19h18" /></svg>
        Menu
      </button>
    </header>
    <component
      :is="mobile ? 'dialog' : 'div'"
      id="workspace-menu"
      ref="rail"
      :aria-label="mobile ? 'Workspace menu' : undefined"
      @click.self="closeMenu"
      @cancel.prevent="closeMenu"
      @keydown.tab="wrapFocus"
    >
      <div class="rail">
        <div class="rail-heading">
          <button
            v-if="mobile"
            ref="closeButton"
            class="menu"
            type="button"
            aria-label="Close menu"
            @click="closeMenu"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 5 14 14M19 5 5 19" /></svg>
          </button>
          <a class="brand" href="/" @click="navigate($event, '/')"
            ><img src="/mark.svg" width="44" height="44" alt="" />AT Fire Sync</a
          >
        </div>
        <div class="rail-body">
          <nav class="item-row-group" aria-label="Workspace">
            <a
              v-for="link in destinations"
              :key="link.href"
              class="item-row"
              :href="link.href"
              :aria-current="section === link.href ? active?.current : undefined"
              @click="navigate($event, link.href, $router)"
            >
              <Icon v-if="'icon' in link" :name="link.icon" />
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path :d="link.path" /></svg>
              {{ link.label }}
            </a>
          </nav>
          <div v-if="logout === 'failed'" ref="failure" class="failure">
            <p role="alert">{{ logoutFailure }}</p>
            <button type="button" @click="signOut">Retry</button>
            <button
              type="button"
              @click="
                logout = 'idle';
                browser.dismissFailure()
              "
            >
              Dismiss
            </button>
          </div>
          <div class="session">
            <button
              class="identity"
              type="button"
              popovertarget="workspace-profile"
              :title="handle || 'Browser options'"
              :aria-label="handle ? `Browser options for ${handle}` : 'Browser options'"
            >
              <span class="avatar" aria-hidden="true">
                <img
                  v-if="profile?.avatar"
                  :key="profile.avatar"
                  :src="profile.avatar"
                  alt=""
                  referrerpolicy="no-referrer"
                  @error="discardAvatar"
                />
                <template v-else-if="initials">{{ initials }}</template>
                <svg v-else viewBox="0 0 24 24">
                  <path d="M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 20a7 6 0 0 1 14 0" />
                </svg>
              </span>
              <bdi>{{ handle || 'Profile' }}</bdi>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m8 9 4-4 4 4m-8 6 4 4 4-4" />
              </svg>
            </button>
          </div>
        </div>
        <div
          id="workspace-profile"
          class="item-row-group"
          popover
          @toggle="($event.target as HTMLElement).matches(':popover-open') && browser.refresh()"
        >
          <a
            class="manage item-row"
            href="/settings/account"
            @click="navigate($event, '/settings/account')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6ZM9 12l2 2 4-4" />
            </svg>
            Account settings
            <Icon name="next" />
          </a>
          <div class="appearance"><span>Theme</span><SiteTheme class="rail-theme" /></div>
          <button
            v-if="canLock"
            class="lock item-row"
            type="button"
            :disabled="busy"
            :title="lockHint"
            aria-describedby="workspace-lock-hint"
            @click="lock"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM12 14v3"
              />
            </svg>
            Lock Sync data
          </button>
          <form
            class="item-row-divider"
            method="post"
            :action="logoutAction"
            @submit.prevent="signOut"
          >
            <input type="hidden" name="binding" :value="binding" />
            <button
              class="item-row"
              type="submit"
              :disabled="!signOutReady || busy"
              :aria-describedby="signOutReady ? 'sign-out-note' : 'sign-out-help sign-out-note'"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5" />
              </svg>
              Sign out<span class="sr-only"> of this browser</span>
            </button>
            <p class="sr-only" id="sign-out-note">Your Firefox devices stay connected.</p>
            <p v-if="!signOutReady" id="sign-out-help" role="status">
              Sign-out is loading. To sign out now, open
              <a href="/settings/clients">Device access</a> and select Browser options.
            </p>
          </form>
        </div>
      </div>
    </component>
    <main id="main" ref="main" tabindex="-1">
      <template v-if="waiting">
        <p v-if="!waiting.failure" role="status">
          {{ waiting.action === 'sign-out' ? 'Signing out…' : 'Locking Sync data…' }}
        </p>
        <template v-else>
          <p role="alert">
            {{ waiting.action === 'sign-out' ? logoutFailure : lockFailure }}
          </p>
          <button
            type="button"
            :disabled="busy"
            @click="waiting.action === 'sign-out' ? signOut() : browser.forget()"
          >
            Retry
          </button>
          <button type="button" :disabled="busy" @click="browser.dismissFailure()">
            Continue signed in
          </button>
        </template>
      </template>
      <template v-else>
        <p v-if="browser.error.value" role="alert">
          {{ browser.warning.value || lockFailure }}
          <button type="button" :disabled="busy" @click="browser.forget()">Retry</button>
        </p>
        <slot name="tools" />
        <slot />
      </template>
    </main>
    <div class="lock-status" aria-live="polite" aria-atomic="true">
      <div v-if="lockConfirmed" class="lock-confirmation">
        <svg class="af-confirm" width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#86efbd" />
          <path
            d="m7 12 3.5 3.5L17 9"
            fill="none"
            stroke="#103831"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <div><strong>Sync data locked</strong><br />Firefox keeps syncing.</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lock-status {
  position: fixed;
  inset: auto 12px calc(20px + env(safe-area-inset-bottom)) 12px;
  z-index: 20;
  pointer-events: none;
}
.lock-confirmation {
  display: flex;
  align-items: center;
  gap: 12px;
  width: fit-content;
  margin: auto;
  padding: 12px 20px;
  border: 1px solid #ffffff36;
  border-radius: 16px;
  background: #172538;
  color: #e0e9f4;
  box-shadow: 0 6px 24px #08162638;
  font-size: 0.875rem;
  line-height: 1.45;
}
.lock-confirmation strong {
  color: white;
  font-size: 1rem;
}
.workspace {
  --workspace-footer: 0px;
  display: grid;
  grid-template-columns: clamp(220px, 18.75vw, 272px) minmax(0, 1fr);
  min-height: 100dvh;
  padding-bottom: var(--workspace-footer);
}
.skip {
  position: absolute;
  top: -100px;
  left: 10px;
  z-index: 5;
  background: var(--paper);
  padding: 10px;
}
.skip:focus {
  top: 10px;
}
main {
  min-width: 0;
  overflow-wrap: anywhere;
  outline-offset: -3px;
}
.failure {
  margin: 8px 12px 12px;
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  align-items: center;
  gap: 8px;
  text-align: center;
  background: var(--panel);
  color: var(--error);
  border: 1px solid currentColor;
  border-radius: 8px;
  padding: 10px;
  font: 600 15px/1.45 var(--sans);
}
.failure p {
  grid-column: 1 / -1;
}
.failure button {
  min-height: 44px;
  padding: 8px;
  border: none;
  border-radius: 6px;
  font: inherit;
  color: var(--ink);
  background: var(--soft);
  cursor: pointer;
}
.rail {
  color-scheme: dark;
  --selection: var(--soft);
  --focus: #aacbff;
  --rail-muted: #bdc7dc;
  --rail-hover: #1c2748;
  --rail-active: #2b3963;
  color: #f6f7ff;
  background: #101733;
  border-right: 1px solid #323e64;
  position: sticky;
  top: 0;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  font: 520 15px/1.4 var(--sans);
}
.brand,
nav > a,
.session > *,
.manage,
#workspace-profile button {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 8px 12px;
  color: inherit;
  font: inherit;
  text-decoration: none;
  border: none;
}
.brand,
.session > * {
  border-radius: 6px;
  background: transparent;
}
.brand {
  padding: 14px 16px;
  font-weight: 680;
  font-size: 20px;
  letter-spacing: -0.03em;
}
.rail-body {
  display: contents;
}
.rail .item-row {
  /* The rail stays dark even when the page theme is light. */
  --soft: var(--rail-hover);
  --line: #354366;
  --focus: #ff985c;
}
nav {
  --section-gap: 24px;
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: auto;
  scrollbar-width: thin;
  padding: 8px 12px 12px;
}
nav > a {
  position: relative;
  flex: none;
  color: #d3dbef;
  gap: 12px;
  padding-inline: 14px;
}
/* Collections and Devices may independently be absent. */
nav > a[href='/settings'] + a,
nav > a:not([href='/devices']) + a:is([href='/devices'], [href='/settings/account']) {
  margin-block-start: var(--section-gap);
}
nav > a[href='/settings'] + a::before,
nav > a:not([href='/devices']) + a:is([href='/devices'], [href='/settings/account'])::before {
  content: '';
  position: absolute;
  inset: calc(var(--section-gap) / -2) 12px auto;
  border-top: 1px solid var(--line);
  pointer-events: none;
}
nav > a svg {
  color: var(--rail-muted);
}
.rail button:enabled {
  cursor: pointer;
}
.rail button:disabled {
  opacity: 0.65;
  cursor: wait;
}
#sign-out-help {
  margin-top: 10px;
  font: 450 14px/1.45 var(--sans);
  color: #d9e2ff;
}
@media (hover: hover) {
  nav > a:hover {
    color: white;
    background: var(--rail-hover);
  }
  .mobile-header .menu:hover,
  .brand:hover {
    background: #1c2748;
  }
  .rail button:where(:not(.item-row)):enabled:hover {
    background: var(--rail-hover);
    color: white;
  }
  .failure button:hover {
    text-decoration: underline;
  }
  .rail .identity:enabled:hover {
    background: var(--rail-active);
    border-color: #526284;
  }
}
nav > a:focus-visible,
#workspace-profile .item-row:focus-visible {
  color: white;
  background: var(--rail-hover);
}
nav > a:is(:hover, :focus-visible) svg,
#workspace-profile .item-row:not(:disabled):is(:hover, :focus-visible) svg,
.identity:is(:hover, :focus-visible) > svg {
  color: var(--focus);
}
nav > a[aria-current] {
  background: var(--rail-active);
  color: white;
  font-weight: 680;
}
nav > a[aria-current]::after {
  content: '';
  position: absolute;
  inset: 10px auto 10px 0;
  width: 3px;
  border-radius: 2px;
  background: var(--focus);
}
nav > a[aria-current] svg {
  color: var(--focus);
  stroke-width: 2.2;
}
.rail nav > a[aria-current]:is(:hover, :focus-visible) {
  background-color: #354366;
}
.workspace .menu:enabled:active,
.rail .brand:active,
.rail .identity:enabled:active,
.rail nav > a[href]:active,
#workspace-profile .item-row:not(:disabled):active {
  background: #415173;
}
@media (forced-colors: active) {
  nav > a[aria-current] {
    outline: 2px solid Highlight;
    outline-offset: -3px;
  }
}
.menu svg,
nav > a svg,
.session svg,
.manage svg,
#workspace-profile button svg {
  width: 18px;
  height: 18px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.85;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.session {
  padding: 12px;
  border-top: 1px solid #323e64;
  font-size: 14px;
}
.session > * {
  width: 100%;
}
.session .identity {
  padding: 7px 8px;
  background: #182241;
  border: 1px solid #344263;
}
.rail:has(#workspace-profile:popover-open) .identity,
.rail .identity:focus-visible {
  background: var(--rail-active);
  border-color: #526284;
}
.identity bdi {
  min-width: 0;
  flex: 1;
  text-align: left;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}
.avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: #c3d4ff;
  color: #19264b;
  font: 650 13px/1 var(--sans);
}
.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: inherit;
}
.identity > svg {
  color: var(--rail-muted);
}
#workspace-profile {
  inset: auto auto 80px 12px;
  margin: 0;
  width: min(260px, 92vw);
  max-height: calc(100dvh - 88px);
  overflow: auto;
  scroll-padding-block: 8px;
  padding: 8px;
  border: 1px solid #415173;
  border-radius: 10px;
  background: #17213f;
  --rail-hover: #273457;
  --line: #354366;
  color: inherit;
  font: 540 14px/1.4 var(--sans);
  box-shadow: 0 6px 20px #070a1b50;
  overflow-wrap: anywhere;
}
.manage svg:last-child {
  margin-left: auto;
  color: var(--rail-muted);
}
.appearance {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 4px 4px 12px;
}
.rail-theme {
  --muted: var(--rail-muted);
  --soft: var(--rail-active);
  --line: #46577d;
}
#workspace-profile button {
  width: 100%;
}
@media (prefers-reduced-motion: no-preference) {
  .rail .item-row,
  .identity,
  .menu,
  .brand {
    transition:
      background-color 140ms ease-out,
      border-color 140ms ease-out,
      color 140ms ease-out;
  }
  .rail .item-row svg,
  .identity > svg,
  .avatar {
    transition:
      color 140ms ease-out,
      translate 160ms ease-out,
      scale 160ms ease-out;
  }
  nav > a:is(:hover, :focus-visible) svg,
  .manage:is(:hover, :focus-visible) svg:last-child {
    translate: 2px 0;
  }
  .identity:is(:hover, :focus-visible) .avatar {
    scale: 1.06;
  }
  .rail .item-row:not(:disabled):active svg,
  .identity:active .avatar {
    scale: 0.94;
  }
  nav > a[aria-current] svg {
    animation: destination-settle 180ms var(--motion-ease);
  }
  @keyframes destination-settle {
    from {
      scale: 0.9;
    }
  }
  #workspace-profile:popover-open {
    animation: profile-enter var(--motion-settle) var(--motion-ease);
  }
  @keyframes profile-enter {
    from {
      translate: 0 4px;
      opacity: 0;
    }
  }
  dialog[open] .rail {
    animation: drawer-enter 180ms var(--motion-ease);
  }
  @keyframes drawer-enter {
    from {
      translate: -12px 0;
    }
  }
}
@media (scripting: none) {
  .appearance {
    display: none;
  }
}
@media (width > 780px) {
  nav {
    min-height: 68px;
    scroll-padding-block: 8px;
  }
  .rail {
    /* At high zoom even the fixed controls may need to scroll. */
    overflow: auto;
    scrollbar-width: thin;
    scroll-padding-block: 8px;
  }
}
@media (width > 780px) and (height <= 540px) {
  .brand {
    padding-block: 4px;
  }
  .brand img {
    width: 34px;
    height: 34px;
  }
  nav {
    --section-gap: 4px;
    padding-block: 3px;
  }
  nav > a + a {
    margin-block-start: 0;
  }
  nav > a:focus-visible {
    outline-offset: -3px;
  }
  .session {
    padding-block: 4px;
  }
  .session .identity {
    padding-block: 5px;
  }
  #workspace-profile {
    bottom: 56px;
    max-height: calc(100dvh - 64px);
  }
}
@media (780px < width <= 860px) {
  .brand {
    font-size: 19px;
  }
  nav,
  .session {
    padding-inline: 8px;
  }
}
@media (max-width: 780px) {
  .workspace {
    --workspace-footer: env(safe-area-inset-bottom, 0px);
    display: block;
  }
  .mobile-header,
  .rail-heading,
  .mobile-header > div,
  .menu {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mobile-header {
    justify-content: space-between;
    border-bottom: 1px solid #323e64;
    background: #101733;
    color: #f6f7ff;
    --focus: #aacbff;
    padding: calc(8px + env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) 8px
      max(12px, env(safe-area-inset-left));
    font: 550 12px/1.3 var(--sans);
    overflow-wrap: anywhere;
  }
  @media (min-height: 600px) {
    .mobile-header.overview {
      position: sticky;
      top: 0;
      z-index: 4;
    }
    .workspace:has(.mobile-header.overview) {
      --overview-header: calc(68px + env(safe-area-inset-top));
    }
  }
  .mobile-header span {
    color: #c1c6d9;
  }
  .mobile-header img,
  .mobile-header .menu {
    flex: none;
  }
  .mobile-header strong {
    display: block;
    color: #f6f7ff;
    font-size: 16px;
  }
  .menu {
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    padding: 8px 11px;
    color: inherit;
    background: #233158;
    border: 1px solid #63739e;
    border-radius: 12px;
    font: 650 15px/1.4 var(--sans);
    cursor: pointer;
  }
  .rail-heading {
    justify-content: space-between;
    flex: none;
    padding: 10px 12px;
    border-bottom: 1px solid #323e64;
  }
  .rail-heading .menu {
    order: 1;
  }
  .brand {
    font-size: 17px;
    padding: 0;
    gap: 6px;
  }
  .brand img {
    width: 32px;
    height: 32px;
  }
  :global(html:has(#workspace-menu:modal)) {
    overflow: hidden;
  }
  dialog#workspace-menu {
    position: fixed;
    inset: 0;
    margin: 0;
    padding: max(8px, env(safe-area-inset-top)) max(36px, env(safe-area-inset-right))
      max(8px, env(safe-area-inset-bottom)) max(8px, env(safe-area-inset-left));
    width: 100%;
    height: 100dvh;
    max-width: none;
    max-height: none;
    border: none;
    background: transparent;
  }
  dialog#workspace-menu::backdrop {
    background: #070a1b99;
  }
  .rail {
    position: static;
    height: auto;
  }
  dialog .rail {
    width: min(320px, 100%);
    height: 100%;
    border: 1px solid #323e64;
    border-radius: 18px;
    box-shadow: 0 10px 40px #070a1b66;
    overflow: hidden;
  }
  dialog .rail-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scroll-padding-block: 8px;
  }
  .rail-body > * {
    flex: none;
  }
  @media (min-height: 600px) {
    dialog .rail-body nav {
      flex: 1;
      overflow: auto;
      scroll-padding-block: 8px;
    }
  }
  nav {
    overflow: visible;
  }
  .session {
    margin-top: auto;
  }
  #workspace-profile {
    inset: auto auto max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
    width: min(260px, calc(100vw - 32px - env(safe-area-inset-left) - env(safe-area-inset-right)));
    max-height: calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    overscroll-behavior: contain;
  }
}
@media (max-width: 360px) {
  .mobile-header,
  .mobile-header > div,
  .mobile-header .menu {
    gap: 5px;
  }
  .mobile-header .menu {
    padding-inline: 8px;
    font-size: 14px;
  }
  .mobile-header img {
    width: 28px;
    height: 28px;
  }
  .mobile-header strong {
    font-size: 15px;
  }
}
@media (max-height: 540px) {
  dialog .rail-heading {
    padding-block: 4px;
  }
  /* The local layers cover each shadow when that end is in view. */
  div#workspace-menu nav,
  dialog .rail-body {
    background:
      linear-gradient(#101733 30%, transparent) top / 100% 24px no-repeat local,
      linear-gradient(transparent, #101733 70%) bottom / 100% 24px no-repeat local,
      linear-gradient(#819ad65c, transparent) top / 100% 12px no-repeat,
      linear-gradient(transparent, #819ad65c) bottom / 100% 12px no-repeat;
  }
}
</style>
