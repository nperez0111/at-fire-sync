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
const brokenAvatar = ref<string>()
const handle = computed(() => {
  const name = (profile.value?.name || props.name)?.trim().replace(/^@/, '')
  return name && !/[\s:@]/.test(name) ? `@${name}` : undefined
})
const initials = computed(() =>
  handle.value
    ?.slice(1)
    .split('.')[0]
    ?.split('-')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase(),
)

onMounted(() => {
  watch(
    [() => props.did, () => props.binding],
    async ([, binding], _, cleanup) => {
      profile.value = undefined
      brokenAvatar.value = undefined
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
function navigate(event: MouseEvent, href: string, router?: Router) {
  const push = beginNavigation(event, href)
  if (!push) return
  closeMenu()
  // Section highlighting also covers clients and inspectors. Only the exact
  // pages with the scoped loader can cross this boundary in the same document.
  const path = route.path.toLowerCase().replace(/\/+$/, '')
  if (['/history', '/passwords', '/devices'].includes(path) && href === path && props.unlockMode)
    event.preventDefault()
  const library = path === '/bookmarks' || path === '/zen'
  const toLibrary = href === '/bookmarks' || href === '/zen'
  if (path === '/bookmarks' && Object.hasOwn(route.query ?? {}, 'demo')) return
  if (
    router &&
    props.did &&
    props.binding &&
    ((path === '/settings' && toLibrary) || (library && href === '/settings'))
  )
    return push(router)
  if (!props.unlockMode || !toLibrary) return
  if (path === href) {
    // Reloading the active library would discard this tab's temporary unlock.
    event.preventDefault()
    if (href === '/bookmarks') emit('bookmarkRoot')
  } else if (props.binding && library) {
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
  { href: '/bookmarks', label: 'Bookmarks', icon: 'all' },
  { href: '/zen', label: 'Zen Spaces', icon: 'live' },
  { href: '/history', label: 'History', path: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2' },
  {
    href: '/passwords',
    label: 'Passwords',
    path: 'M14 13a6 6 0 1 0-3-3l-8 8v3h4v-3h3v-2zM17 7h.01',
  },
  {
    href: '/devices',
    label: 'Devices',
    path: 'M12 17H2V4h16v4M5 21h7M9 17v4M15 10h7v11h-7zM18 18h1',
  },
  {
    href: '/settings/account',
    label: 'Account',
    path: 'M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1',
  },
]
const collections = provideWorkspaceSummary(() => props)
const destinations = computed(() =>
  links.filter((link) => {
    if (link.href === '/bookmarks') return collections.value?.bookmarks
    if (link.href === '/zen') return collections.value?.spaces
    if (link.href === '/history') return collections.value?.history || section.value === link.href
    if (link.href === '/devices') return collections.value?.clients || section.value === link.href
    if (link.href === '/passwords')
      return collections.value?.passwords || section.value === link.href
    return true
  }),
)
const destination = computed(
  () => active.value?.title ?? links.find((link) => section.value === link.href)?.label,
)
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

function closeMenu() {
  if (!expanded.value || !(rail.value instanceof HTMLDialogElement)) return
  rail.value.querySelector<HTMLElement>(':popover-open')?.hidePopover()
  rail.value.close()
  expanded.value = false
  trigger.value?.focus()
}

function wrapFocus(event: KeyboardEvent) {
  if (!expanded.value) return
  const popover = rail.value?.querySelector<HTMLElement>('#workspace-profile:popover-open')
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
watch([browser.saved, () => props.unlockMode], () => {
  if (browser.saved.value || props.unlockMode) clearConfirmation()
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
const { refresh: checkTrust } = browser
const canLock = computed(() => browser.saved.value || !!props.unlockMode)
const lockHint = 'Remove the saved key and cached data from this browser. Firefox keeps syncing.'
const signingOut = ref(false)
const logoutFailed = ref(false)
const busy = computed(() => signingOut.value || !!browser.pending.value)
const failure = ref<HTMLElement>()
watch(
  logoutFailed,
  (failed) => {
    if (!failed) return
    rail.value?.querySelector<HTMLElement>(':popover-open')?.hidePopover()
    if (mobile.value && !expanded.value) openMenu()
    failure.value?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)
watch(
  () => props.unlockMode,
  (mode) => {
    if (!mode) closeMenu()
  },
)

onMounted(() => {
  signOutReady.value = true
})

async function lock() {
  if (busy.value || !canLock.value) return
  rail.value?.querySelector<HTMLElement>(':popover-open')?.hidePopover()
  closeMenu()
  // Let the entry panel take focus after the popover restores its invoker.
  if (!mobile.value && props.unlockMode && document.activeElement instanceof HTMLElement)
    document.activeElement.blur()
  if (browser.saved.value || props.unlockMode === 'trusted') await browser.forget()
  else if (await browser.lock()) confirmLock()
}

async function signOut() {
  if (busy.value) return
  logoutFailed.value = false
  signingOut.value = true
  const { binding } = props
  try {
    const removed = await browser.signOut(async () => {
      // The shared workspace CSP disables HTML forms. Logout returns a 303.
      const response = await fetch('/settings/logout', {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ binding: binding ?? '' }),
      })
      if (response.type !== 'opaqueredirect' && !response.ok) throw new Error()
    })
    window.location.replace(removed ? '/' : '/#browser-cleanup')
  } catch {
    if (!waiting.value) logoutFailed.value = true
  } finally {
    signingOut.value = false
  }
}
</script>

<template>
  <div class="workspace" :data-account-binding="binding">
    <a class="skip" href="#main">Skip to content</a>
    <span v-if="canLock" id="workspace-lock-hint" class="sr-only">{{ lockHint }}</span>
    <header v-if="mobile" class="mobile-header">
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
              <Icon v-if="link.icon" :name="link.icon" />
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path :d="link.path" /></svg>
              {{ link.label }}
            </a>
          </nav>
          <div v-if="logoutFailed" ref="failure" class="failure">
            <p role="alert">Couldn’t sign out.</p>
            <button type="button" @click="signOut">Retry</button>
            <button
              type="button"
              @click="
                logoutFailed = false;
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
                  v-if="profile?.avatar && brokenAvatar !== profile.avatar"
                  :key="profile.avatar"
                  :src="profile.avatar"
                  alt=""
                  referrerpolicy="no-referrer"
                  @error="
                    brokenAvatar =
                      ($event.target as HTMLImageElement).getAttribute('src') ?? undefined
                  "
                />
                <template v-else-if="initials">{{ initials }}</template>
                <svg v-else viewBox="0 0 24 24">
                  <path d="M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 20a7 6 0 0 1 14 0" />
                </svg>
              </span>
              <span class="profile-label">
                <bdi>{{ handle || 'Profile' }}</bdi>
              </span>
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
          @toggle="($event.target as HTMLElement).matches(':popover-open') && checkTrust()"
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
          <div class="appearance"><span>Theme</span><SiteTheme /></div>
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
            action="/settings/logout"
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
    <main id="main" tabindex="-1">
      <template v-if="waiting">
        <p v-if="!waiting.failure" role="status">
          {{ waiting.action === 'sign-out' ? 'Signing out…' : 'Locking Sync data…' }}
        </p>
        <template v-else>
          <p role="alert">
            {{
              waiting.action === 'sign-out'
                ? 'Couldn’t sign out.'
                : 'Couldn’t lock Sync data. The saved key may still be available.'
            }}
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
          {{
            browser.warning.value ||
            'Couldn’t lock Sync data. The saved key may still be available.'
          }}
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

<style scoped src="./shell.css"></style>
