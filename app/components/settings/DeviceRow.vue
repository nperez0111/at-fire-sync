<script setup lang="ts">
import type { Device } from '../../../shared/settings'
import Timestamp from './Timestamp.vue'

const { device } = defineProps<{ device: Device }>()
const name = computed(() =>
  typeof device.name === 'string' && device.name.trim() ? device.name : 'Firefox',
)
const type = computed(() =>
  device.type === 'mobile'
    ? 'Phone'
    : device.type === 'tablet'
      ? 'Tablet'
      : device.type === 'desktop'
        ? 'Desktop'
        : 'Unknown type',
)
const description = computed(() => (device.authorized ? `${type.value} · Authorized` : type.value))
const icons = {
  'Unknown type': 'M12 2a10 10 0 1 0 .01 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 17h.01',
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
    !rename.value?.open &&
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
    if (rename.value) rename.value.open = false
    draft.value = name.value
    error.value = ''
    reauth.value = false
    return
  }
  document.addEventListener('click', dismiss)
  document.addEventListener('focusin', dismiss)
  const first = rename.value ?? confirmation.value
  first?.querySelector('summary')?.focus()
}

function close() {
  if (saving.value || !menu.value?.open) return
  menu.value.open = false
  menu.value.querySelector('summary')?.focus()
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
          {{ type }}
          <template v-if="device.authorized === false"> · Session inactive</template>
          · Last sync: <Timestamp v-if="device.activity" :seconds="device.activity" />
          <template v-else>Unavailable</template>
        </p>
      </div>
    </div>
    <div class="af-controls">
      <details ref="menu" class="device-more" @keydown.esc="close()" @toggle="toggleMenu">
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
        <div class="actions">
          <details
            v-if="!device.pending"
            ref="rename"
            class="af-rename"
            :name="`edit-${device.id}`"
            @toggle="rename?.open && input?.select()"
          >
            <summary
              :aria-label="`Rename ${name}`"
              :aria-disabled="saving"
              @click="saving && $event.preventDefault()"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="M15 5l4 4M4 16l13-13a2.83 2.83 0 0 1 4 4L8 20l-5 1Z" />
              </svg>
              Rename…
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
                  @click.prevent="close()"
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
            ref="confirmation"
            class="af-disconnect"
            :name="`edit-${device.id}`"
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
                This server will immediately block new Sync requests from this device. Data on the
                device and in your Space will stay intact.
              </p>
              <div class="af-row">
                <button class="af-action" :disabled="saving">Disconnect</button>
                <a ref="cancel" class="af-small" href="/settings/clients" @click.prevent="close()"
                  >Cancel</a
                >
              </div>
            </form>
          </details>
        </div>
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
  --inset: 4px;
  position: relative;
  padding: 14px var(--inset);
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
  padding-right: 3rem;
}
.device-icon {
  display: grid;
  place-items: center;
  width: clamp(36px, 8vw, 44px);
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
  overflow-wrap: anywhere;
  margin: 0;
  font: 650 16px/1.3 var(--sans);
  letter-spacing: -0.025em;
}
.af-client .af-updated {
  color: var(--muted);
  font-size: 14px;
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
    font-size: 14px;
  }
}
.af-controls details {
  font-size: 0.92rem;
}
.af-controls :is(summary, .af-action) {
  min-height: 2.75rem;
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
  top: 17px;
  width: 2.75rem;
  border: 1px solid var(--line);
  background: var(--panel);
  justify-content: center;
  border-radius: 50%;
  color: var(--muted);
}
.af-controls > details:is([open], :hover) > summary {
  color: var(--accent);
  background: var(--soft);
}
.af-controls form {
  overflow-wrap: anywhere;
  border-top: 1px solid var(--line);
  margin-top: 1rem;
  padding-top: 1rem;
}
.af-controls input {
  font-family: inherit;
}
.af-disconnect form p {
  margin: 0.5rem 0 1rem;
  color: var(--muted);
}
.af-controls .af-row {
  justify-content: flex-start;
  margin: 0;
}
.af-controls .af-action {
  padding: 0.6rem 0.85rem;
  font-size: 0.92rem;
}
.actions:not(:has(details[open])) {
  position: absolute;
  right: var(--inset);
  top: 3.8rem;
  z-index: 3;
  padding: 0.3rem;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: 0 8px 30px #04092035;
}
.actions summary {
  padding-inline: 0.85rem;
  border-radius: 10px;
  color: var(--ink);
}
.af-controls .af-disconnect summary {
  color: var(--error);
}
.actions summary:hover {
  background: var(--soft);
}
.actions:has(details[open]) summary {
  display: none;
}
@media (prefers-reduced-motion: no-preference) {
  .device-more > summary svg {
    transition: transform 150ms var(--motion-ease, ease-out);
  }
  .device-more[open] > summary svg {
    transform: rotate(90deg);
  }
  .device-more[open] > .actions:not(:has(details[open])) {
    animation: reveal 150ms var(--motion-ease, ease-out);
  }
  @keyframes reveal {
    from {
      opacity: 0.6;
      transform: translateY(-4px);
    }
  }
}
.af-disconnect button {
  background: var(--error);
}
.af-controls input[type='hidden'] {
  display: none;
}
</style>
