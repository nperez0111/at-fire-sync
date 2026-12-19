<script setup lang="ts">
import type { Device } from '../../../shared/settings'
import Timestamp from './Timestamp.vue'

const { device } = defineProps<{ device: Device }>()
const name = computed(() =>
  typeof device.name === 'string' && device.name.trim() ? device.name : 'Firefox',
)
const type = computed(() =>
  device.type === 'mobile' ? 'Phone' : device.type === 'tablet' ? 'Tablet' : 'Desktop',
)
const description = computed(() => (device.authorized ? `${type.value} · Authorized` : type.value))
const icons = {
  Phone: 'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2ZM11 18.5h2',
  Tablet: 'M6 2h12q2 0 2 2v16q0 2-2 2H6q-2 0-2-2V4q0-2 2-2ZM11 18.5h2',
  Desktop: 'M4 3.5h16q2 0 2 2V15q0 2-2 2H4q-2 0-2-2V5.5q0-2 2-2ZM12 17v4m-4 0h8',
}
const rename = ref<HTMLDetailsElement>()
const input = ref<HTMLInputElement>()
const draft = ref(name.value)
const menu = ref<HTMLDetailsElement>()
const confirmation = ref<HTMLDetailsElement>()
const cancel = ref<HTMLAnchorElement>()
const saving = ref(false)
const error = ref('')
const reauth = ref(false)
let request: AbortController | undefined

function dismiss(event: Event) {
  if (
    menu.value?.open &&
    !confirmation.value?.open &&
    event.target instanceof Node &&
    !menu.value.contains(event.target)
  )
    menu.value.open = false
}

function stopListening() {
  document.removeEventListener('click', dismiss)
  document.removeEventListener('focusin', dismiss)
}

onBeforeUnmount(() => {
  request?.abort()
  stopListening()
})

function toggleMenu() {
  if (!menu.value?.open) {
    stopListening()
    if (confirmation.value) confirmation.value.open = false
    return
  }
  document.addEventListener('click', dismiss)
  document.addEventListener('focusin', dismiss)
  if (!confirmation.value?.open) confirmation.value?.querySelector('summary')?.focus()
}

function close(active?: HTMLDetailsElement) {
  if (saving.value || !active?.open) return
  if (active === rename.value) {
    draft.value = name.value
    error.value = ''
    reauth.value = false
  }
  if (confirmation.value) confirmation.value.open = false
  active.open = false
  active.querySelector('summary')?.focus()
}

async function save() {
  if (saving.value || !input.value) return
  draft.value = input.value.value
  saving.value = true
  error.value = ''
  reauth.value = false
  request = new AbortController()
  try {
    const response = await fetch('/settings/rename', {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({ id: device.id, name: draft.value }),
      signal: request.signal,
    })
    if (response.status === 403) {
      error.value = 'Sign in again in a new tab, then return here and click Save name.'
      reauth.value = true
    } else if (response.status === 400) {
      error.value = 'Enter a name with 1 to 80 visible characters.'
      input.value?.focus()
    } else if (response.status === 404) {
      error.value = 'This device is no longer listed. Refresh the page to see your devices.'
    } else if (response.ok && (await response.json()).saved) {
      location.replace('/settings/clients')
    } else {
      throw Error()
    }
  } catch {
    error.value = 'Couldn’t confirm the new name. Check your connection and try again.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="af-client">
    <div class="device-summary">
      <span class="device-icon" role="img" :aria-label="description" :title="description">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path :d="icons[type]" /></svg>
      </span>
      <div>
        <h3><bdi>{{ name }}</bdi></h3>
        <p class="af-updated">
          {{
            device.authorized === undefined
              ? 'Session unknown · '
              : !device.authorized
                ? 'Session inactive · '
                : ''
          }}
          <template v-if="device.activity"
            >Last sync <Timestamp :seconds="device.activity"
          /></template>
          <template v-else>Waiting for first sync</template>
        </p>
      </div>
    </div>
    <div class="af-controls">
      <details
        v-if="!device.pending"
        ref="rename"
        class="af-rename"
        :name="`edit-${device.id}`"
        @keydown.esc="close(rename)"
        @toggle="rename?.open && input?.select()"
      >
        <summary
          title="Rename device"
          :aria-label="`Rename ${name}`"
          :aria-disabled="saving"
          @click="saving && $event.preventDefault()"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M15 5l4 4M4 16l13-13a2.83 2.83 0 0 1 4 4L8 20l-5 1Z" />
          </svg>
        </summary>
        <form action="/settings/rename" method="post" @submit.prevent="save">
          <input type="hidden" name="id" :value="device.id" />
          <label
            >Device name
            <input
              ref="input"
              v-model="draft"
              name="name"
              maxlength="80"
              required
              :readonly="saving"
            />
          </label>
          <div class="af-row">
            <button class="af-action" :disabled="saving">
              {{ saving ? 'Saving…' : 'Save name' }}
            </button>
            <a
              class="af-small"
              href="/settings/clients"
              :aria-disabled="saving"
              @click.prevent="close(rename)"
              >Cancel</a
            >
          </div>
          <div role="alert">
            <span>{{ error }}</span>
            <a href="/settings/clients" target="_blank" rel="noopener" :hidden="!reauth"
              >Sign in again ↗</a
            >
          </div>
        </form>
      </details>
      <details
        ref="menu"
        class="device-more"
        :name="`edit-${device.id}`"
        @keydown.esc="close(menu)"
        @toggle="toggleMenu"
      >
        <summary
          title="Device options"
          :aria-label="`More options for ${name}`"
          :aria-disabled="saving"
          @click="saving && $event.preventDefault()"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path stroke-width="3.5" d="M5 12h.01M12 12h.01M19 12h.01" />
          </svg>
        </summary>
        <details
          ref="confirmation"
          class="af-disconnect"
          @toggle="confirmation?.open && cancel?.focus()"
        >
          <summary :aria-label="`Disconnect ${name}`">
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5" />
            </svg>
            Disconnect…
          </summary>
          <form action="/settings/disconnect" method="post">
            <input type="hidden" name="id" :value="device.id" />
            <strong>Disconnect <bdi>{{ name }}</bdi>?</strong>
            <p>
              New Sync requests from this device are blocked immediately. Local data and your Space
              won’t be erased.
            </p>
            <div class="af-row">
              <button class="af-action">Disconnect</button>
              <a ref="cancel" class="af-small" href="/settings/clients" @click.prevent="close(menu)"
                >Cancel</a
              >
            </div>
          </form>
        </details>
      </details>
    </div>
  </section>
</template>

<style scoped>
svg {
  width: 20px;
  height: 20px;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  fill: none;
}
[role='alert'] {
  color: var(--error);
}
.af-client {
  --inset: clamp(0.65rem, 2vw, 1.35rem);
  position: relative;
  padding: 1rem var(--inset);
}
.af-client + .af-client {
  border-top: 1px solid var(--line);
}
.device-summary {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: clamp(0.6rem, 2vw, 1rem);
  min-height: 3rem;
  padding-right: 5.5rem;
}
.device-icon {
  display: grid;
  place-items: center;
  width: clamp(2.35rem, 8vw, 3rem);
  aspect-ratio: 1;
  border-radius: 30%;
  background: var(--soft);
  color: var(--accent);
}
.device-icon svg {
  width: 56%;
  height: auto;
}
.af-client h3 {
  margin: 0;
  font: 650 1.06rem/1.3 var(--sans);
  letter-spacing: -0.025em;
}
.af-client .af-updated {
  color: var(--muted);
  font-size: 0.86rem;
  margin: 0.18rem 0 0;
  line-height: 1.4;
}
@media (max-width: 520px) {
  .device-summary {
    align-items: start;
  }
  .af-client .device-summary h3 {
    font-size: 1rem;
  }
  .device-summary .af-updated {
    margin-top: 0.4rem;
    font-size: 0.79rem;
  }
}
.af-controls details {
  font-size: 0.92rem;
}
.af-controls :is(summary, .af-action) {
  min-height: 2.75rem;
}
.af-controls summary:hover {
  text-decoration: underline;
}
.af-controls summary {
  padding-block: 0.65rem;
  margin-bottom: 0;
  display: flex;
  align-items: center;
  gap: 0.55rem;
  list-style: none;
  cursor: pointer;
}
.af-controls summary::-webkit-details-marker {
  display: none;
}
.af-controls > details > summary {
  position: absolute;
  right: var(--inset);
  top: 1.125rem;
  width: 2.75rem;
  justify-content: center;
  border-radius: 50%;
  color: var(--muted);
}
.af-controls > .af-rename > summary {
  right: calc(var(--inset) + 2.75rem);
}
.af-controls > details:is([open], :hover) > summary {
  color: var(--accent);
  background: var(--soft);
}
.af-controls form {
  border-top: 1px solid var(--line);
  margin-top: 1rem;
  padding-top: 1rem;
}
.af-controls input {
  font-family: inherit;
}
.af-controls .af-row {
  justify-content: flex-start;
  margin: 0;
}
.af-controls .af-action {
  padding: 0.6rem 0.85rem;
  font-size: 0.92rem;
}
.device-more:not([open]) .af-disconnect {
  display: none;
}
.af-controls .af-disconnect:not([open]) {
  position: absolute;
  right: var(--inset);
  top: 4.1rem;
  z-index: 3;
  padding: 0.3rem;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 1rem;
  box-shadow: 0 8px 30px #04092035;
}
.af-controls .af-disconnect summary {
  padding-inline: 0.85rem;
  border-radius: 0.7rem;
  color: var(--error);
}
.af-controls .af-disconnect summary:hover {
  background: var(--soft);
  text-decoration: none;
}
.af-disconnect[open] > summary {
  display: none;
}
.af-disconnect button {
  background: var(--error);
}
</style>
