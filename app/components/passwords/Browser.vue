<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { SyncConflictError } from '../../../packages/client/index'
import { PasswordRefreshError, type Login } from '../../../src/client/passwords'
import LocalSearchHeading from '../LocalSearchHeading.vue'

const props = defineProps<{
  logins: Login[]
  skipped: number
  save: (id: string, username: string, password: string) => Promise<void>
}>()
const query = ref('')
const order = ref<'site' | 'used' | 'changed'>('site')
const selected = ref<string>()
const opened = ref(false)
const limit = ref(100)
const list = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const editButton = ref<HTMLButtonElement>()
const usernameInput = ref<HTMLInputElement>()
const alert = ref<HTMLElement>()
const heading = ref<HTMLElement>()
const matches = computed(() => {
  const terms = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  const sort = order.value
  return props.logins
    .filter((login) => {
      const text = `${login.origin} ${login.username}`.toLowerCase()
      return terms.every((term) => text.includes(term))
    })
    .sort(
      (a, b) =>
        (sort === 'site' ? 0 : b[sort] - a[sort]) ||
        a.site.localeCompare(b.site) ||
        a.username.localeCompare(b.username),
    )
})
const unit = computed(() => {
  if (query.value.trim()) return matches.value.length === 1 ? 'match' : 'matches'
  return matches.value.length === 1 ? 'login' : 'logins'
})
const active = computed(
  () => matches.value.find((login) => login.id === selected.value) ?? matches.value[0],
)
const editing = ref(false)
const saving = ref(false)
const username = ref('')
const replacement = ref('')
const visible = ref(false)
const feedback = ref('')
const copied = ref<'username' | 'password'>()
let copyTimer: ReturnType<typeof setTimeout>
let copyRequest = 0
function resetFeedback() {
  copyRequest++
  clearTimeout(copyTimer)
  copied.value = undefined
  feedback.value = ''
}
const failure = ref('')
const calendar = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
let timer: ReturnType<typeof setTimeout>
function hide() {
  clearTimeout(timer)
  visible.value = false
}
watch(replacement, (value) => {
  if (!value) hide()
})
function reveal() {
  if (visible.value) return hide()
  visible.value = true
  timer = setTimeout(hide, 30000)
}
function leaveDetails(event: FocusEvent) {
  const article = event.currentTarget as HTMLElement
  if (event.relatedTarget instanceof Node && !article.contains(event.relatedTarget)) hide()
}
onMounted(() => {
  document.addEventListener('visibilitychange', hide)
  window.addEventListener('blur', hide)
  window.addEventListener('pagehide', hide)
  window.addEventListener('beforeprint', hide)
})
onUnmounted(() => {
  resetFeedback()
  hide()
  document.removeEventListener('visibilitychange', hide)
  window.removeEventListener('blur', hide)
  window.removeEventListener('pagehide', hide)
  window.removeEventListener('beforeprint', hide)
})
function select(id?: string) {
  hide()
  resetFeedback()
  selected.value = id
  opened.value = !!id
  if (id) void nextTick(focusDetails)
}
function focusDetails() {
  if (editButton.value && !editButton.value.disabled) editButton.value.focus()
  else heading.value?.focus()
}
function clearSearch() {
  query.value = ''
  search.value?.focus()
}
function backToTop() {
  if (list.value) list.value.scrollTop = 0
  window.scrollTo({ top: 0, behavior: 'instant' })
  search.value?.focus({ preventScroll: true })
}
async function focusRow(index: number) {
  if (index >= limit.value) limit.value += 100
  await nextTick()
  list.value?.querySelectorAll<HTMLButtonElement>('.item')[index]?.focus()
}
function move(event: KeyboardEvent, step: number) {
  if (!list.value || event.isComposing) return
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
  event.preventDefault()
  const rows = Array.from(list.value.querySelectorAll<HTMLButtonElement>('.item'))
  const index = rows.findIndex((row) => row === event.target)
  const next = index + step
  if (next < 0) search.value?.focus()
  else if (next < matches.value.length) void focusRow(next)
}
function escape(event: KeyboardEvent) {
  if (event.isComposing || saving.value) return
  if (visible.value) {
    event.preventDefault()
    hide()
  } else if (editing.value) edit()
  else if (event.target === search.value) clearSearch()
  else if (opened.value) back()
}
function back() {
  hide()
  const row = list.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')
  opened.value = false
  resetFeedback()
  void nextTick(() => (row ?? search.value)?.focus())
}
watch(
  [query, order],
  () => {
    select()
    limit.value = 100
    if (list.value) list.value.scrollTop = 0
    const directory = search.value?.closest('.directory')
    if (directory && directory.getBoundingClientRect().top < 0)
      directory.scrollIntoView({ block: 'start' })
  },
  { flush: 'sync' },
)
async function copy(login: Login, field: 'username' | 'password') {
  resetFeedback()
  const request = copyRequest
  try {
    await navigator.clipboard.writeText(login[field])
    if (request !== copyRequest) return
    if (field === 'password') hide()
    copied.value = field
    feedback.value = field === 'password' ? 'Password copied.' : 'Username copied.'
    copyTimer = setTimeout(resetFeedback, 2500)
  } catch {
    if (request === copyRequest)
      feedback.value =
        field === 'password' && !visible.value
          ? 'Clipboard unavailable. Show the password to select and copy it manually.'
          : 'Clipboard unavailable. Select and copy the text manually.'
  }
}
function edit(login?: Login) {
  hide()
  resetFeedback()
  username.value = login?.username ?? ''
  replacement.value = ''
  editing.value = !!login
  if (login) selected.value = login.id
  void nextTick(() => (login ? usernameInput.value?.focus() : focusDetails()))
}
async function submit(login: Login) {
  if (saving.value || failure.value) return
  saving.value = true
  hide()
  try {
    await props.save(login.id, username.value, replacement.value || login.password)
    edit()
    let index = matches.value.findIndex((item) => item.id === login.id)
    if (index < 0 && query.value) {
      query.value = ''
      index = matches.value.findIndex((item) => item.id === login.id)
    }
    // Renaming can move the saved login beyond the currently rendered rows.
    if (index >= limit.value) limit.value = Math.ceil((index + 1) / 100) * 100
    select(login.id)
    feedback.value = 'Changes saved.'
  } catch (error) {
    failure.value =
      error instanceof PasswordRefreshError
        ? 'Login saved. Reload to see the updated passwords.'
        : error instanceof SyncConflictError
          ? 'Firefox Sync changed. Reload before editing this login again.'
          : 'Couldn’t confirm the updated login. Reload and check before trying again.'
    await nextTick()
    alert.value?.focus()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="vault" aria-labelledby="password-title" @keydown.esc="escape">
    <LocalSearchHeading heading-id="password-title" title="Passwords" />
    <p v-if="failure" ref="alert" role="alert" tabindex="-1">
      {{ failure }} <a href="/passwords">Reload passwords</a>
    </p>
    <div class="browser" :class="{ opened: opened && active }">
      <div class="directory" :class="{ wide: !logins.length }">
        <div v-if="logins.length" class="tools" role="search">
          <div class="search">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10" cy="10" r="7" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              ref="search"
              v-model="query"
              @keydown.down="move($event, 1)"
              @keydown.enter="!$event.isComposing && matches[0] && select(matches[0].id)"
              type="search"
              placeholder="Site or username"
              aria-label="Search site or username"
              aria-describedby="password-title-privacy"
              autocomplete="off"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
              :disabled="editing"
            />
            <button
              v-if="query"
              class="erase"
              aria-label="Clear search"
              :disabled="editing"
              @click="clearSearch"
            >
              ×
            </button>
          </div>
          <div class="summary">
            <span role="status"> {{ matches.length.toLocaleString() }} {{ unit }} </span>
            <select
              v-model="order"
              class="control"
              :class="{ active: order !== 'site' }"
              aria-label="Sort logins"
              :disabled="editing"
            >
              <option value="site">Site A–Z</option>
              <option value="used">Last used</option>
              <option value="changed">Last changed</option>
            </select>
          </div>
        </div>
        <p v-if="skipped" class="skipped">
          {{ skipped.toLocaleString() }} synced {{ skipped === 1 ? 'record is' : 'records are' }}
          unavailable and excluded from search.
        </p>
        <div v-if="!logins.length" class="empty">
          <h2>{{ skipped ? 'No logins to show' : 'No saved logins here yet' }}</h2>
          <p v-if="!skipped">Turn on password sync in Firefox and sync again.</p>
        </div>
        <div v-else-if="!matches.length" class="empty">
          <h2>No matching logins</h2>
          <p>Try a different site or username.</p>
          <button @click="clearSearch">Clear search</button>
        </div>
        <div v-else ref="list" class="list item-row-group item-row-divided">
          <button
            v-for="login in matches.slice(0, limit)"
            :key="login.id"
            class="item item-row"
            :aria-current="active?.id === login.id"
            :disabled="editing"
            @keydown.down="move($event, 1)"
            @keydown.up="move($event, -1)"
            @click="select(login.id)"
          >
            <span class="mark" aria-hidden="true">{{ login.site[0]?.toUpperCase() }}</span>
            <span>
              <bdi>{{ login.site }}</bdi>
              <small dir="auto">{{ login.username || 'No username' }}</small>
              <small v-if="order !== 'site'">
                {{ order === 'used' ? 'Used' : 'Changed' }}
                {{ login[order] ? calendar.format(login[order]) : '—' }}
              </small>
            </span>
          </button>
          <div v-if="matches.length > 12" class="pagination">
            <button
              v-if="matches.length > limit"
              class="more"
              :disabled="editing"
              @click="focusRow(limit)"
            >
              Show more logins
            </button>
            <button class="top" :disabled="editing" @click="backToTop">Back to top</button>
          </div>
        </div>
      </div>
      <article v-if="active" @focusout="leaveDetails">
        <button v-if="!editing" class="back" @click="back">← All logins</button>
        <div class="row headline">
          <div>
            <h2 ref="heading" tabindex="-1"><bdi>{{ active.site }}</bdi></h2>
            <p>{{ active.origin }}</p>
            <p v-if="active.realm">Realm: {{ active.realm }}</p>
          </div>
          <button
            v-if="!editing"
            ref="editButton"
            class="edit"
            :disabled="!!failure"
            @click="edit(active)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m4 16 12-12 4 4-12 12H4zm9-9 4 4" /></svg
            >Edit
          </button>
        </div>
        <form v-if="editing" autocomplete="off" @submit.prevent="submit(active)">
          <label
            >Username
            <input
              ref="usernameInput"
              v-model="username"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              autocapitalize="none"
              :disabled="saving"
            />
          </label>
          <label for="replacement">New password</label>
          <div class="row">
            <input
              id="replacement"
              v-model="replacement"
              :type="visible ? 'text' : 'password'"
              autocomplete="new-password"
              autocorrect="off"
              aria-describedby="password-hint"
              spellcheck="false"
              autocapitalize="none"
              :disabled="saving"
            />
            <button
              type="button"
              :aria-label="visible ? 'Hide new password' : 'Show new password'"
              :disabled="saving || (!replacement && !visible)"
              @click="reveal"
            >
              {{ visible ? 'Hide' : 'Show' }}
            </button>
          </div>
          <small id="password-hint">Leave blank to keep the current password.</small>
          <p>Saving updates Firefox Sync. It doesn’t change your password on the website.</p>
          <div class="actions">
            <button type="button" :disabled="saving" @click="edit()">Cancel</button>
            <button
              class="save"
              :disabled="
                saving ||
                !!failure ||
                (username === active.username && (!replacement || replacement === active.password))
              "
            >
              {{ saving ? 'Saving…' : 'Save changes' }}
            </button>
          </div>
        </form>
        <dl v-else class="credentials">
          <dt>Username</dt>
          <dd class="row">
            <bdi>{{ active.username || 'No username' }}</bdi>
            <button
              v-if="active.username"
              class="copy"
              :class="{ copied: copied === 'username' }"
              aria-label="Copy username"
              @click="copy(active, 'username')"
            >
              {{ copied === 'username' ? 'Copied ✓' : 'Copy' }}
            </button>
          </dd>
          <dt>Password</dt>
          <dd class="row">
            <code v-if="visible" dir="ltr">{{ active.password }}</code>
            <code v-else aria-hidden="true">••••••••••••</code>
            <button :aria-label="visible ? 'Hide password' : 'Show password'" @click="reveal">
              {{ visible ? 'Hide' : 'Show' }}
            </button>
            <button
              class="copy"
              :class="{ copied: copied === 'password' }"
              aria-label="Copy password"
              @click="copy(active, 'password')"
            >
              {{ copied === 'password' ? 'Copied ✓' : 'Copy' }}
            </button>
          </dd>
        </dl>
        <p :class="copied ? 'sr-only' : 'feedback'" role="status">{{ feedback }}</p>
        <dl v-if="!editing" class="dates">
          <template v-if="active.used"
            ><dt>Last used</dt>
            <dd>{{ calendar.format(active.used) }}</dd></template
          >
          <template v-if="active.changed"
            ><dt>Password changed</dt>
            <dd>{{ calendar.format(active.changed) }}</dd></template
          >
          <template v-if="active.created"
            ><dt>Created</dt>
            <dd>{{ calendar.format(active.created) }}</dd></template
          >
          <template v-if="active.uses != null"
            ><dt>Times used</dt>
            <dd>{{ active.uses }}</dd></template
          >
        </dl>
      </article>
    </div>
  </section>
</template>

<style scoped src="../collection-search.css"></style>
<style scoped>
.vault {
  max-width: 64rem;
  margin: auto;
  padding: clamp(1rem, 2vw, 1.75rem) clamp(1rem, 4vw, 3rem);
}
h2 {
  font-size: 1.45rem;
}
p,
small,
dt {
  color: var(--muted);
  font-size: 0.85rem;
}
[role='alert'] {
  color: var(--error);
  margin-top: 1rem;
}
.browser {
  display: grid;
  grid-template-columns: minmax(17rem, 38%) minmax(0, 1fr);
  gap: 1.5rem;
}
.directory {
  min-width: 0;
}
.directory.wide {
  grid-column: 1 / -1;
}
.row,
.actions,
button {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.row {
  justify-content: space-between;
}
button {
  font: 600 0.85rem var(--sans);
  padding: 0.65rem 0.5rem;
  min-height: 44px;
}
button:where(:not(.item-row)) {
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  border: 0;
  border-radius: 0.6rem;
}
button:not(.item-row):hover:enabled {
  background: var(--soft);
}
button:disabled,
input:disabled,
select:disabled {
  opacity: 0.55;
  cursor: default;
}
form input {
  font: inherit;
  width: 100%;
  min-width: 0;
  background: var(--field);
  color: var(--ink);
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  padding: 0.65rem;
}
svg {
  width: 1.1rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
}
.list {
  overflow: auto;
  height: clamp(21rem, 60dvh, 42rem);
  padding-block: 0.5rem;
}
.item {
  width: 100%;
  padding: 0.8rem;
  gap: 0.8rem;
  text-align: left;
  font-size: 0.95rem;
}
.item[aria-current='true'] {
  background: var(--soft);
  box-shadow: inset 3px 0 var(--accent);
}
.mark {
  flex: none;
  width: 2.4rem;
  height: 2.4rem;
  display: grid;
  place-items: center;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 0.8rem;
  color: var(--accent);
}
.item span:last-child {
  min-width: 0;
}
.item bdi,
.item small {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.item small {
  font-weight: 400;
  margin-top: 0.25rem;
}
article {
  padding-left: 1.5rem;
  border-left: 1px solid var(--line);
  overflow-wrap: anywhere;
  container-type: inline-size;
}
.headline p {
  margin-top: 0.3rem;
}
.headline > div {
  min-width: 0;
}
.edit {
  flex: none;
  border: 1px solid var(--line);
  padding-inline: 1rem;
}
dl {
  margin: 1.5rem 0 0;
}
dd {
  margin: 0;
}
.credentials {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 0.9rem;
  padding-inline: 1rem;
}
.credentials dt {
  padding-top: 0.8rem;
  font-weight: 600;
}
.credentials dd {
  padding-bottom: 0.7rem;
  min-height: 3.15rem;
  gap: 0.25rem;
}
.credentials dd + dt {
  border-top: 1px solid var(--line);
}
.credentials button {
  background: var(--paper);
  border: 1px solid var(--line);
  justify-content: center;
  min-width: 3.5rem;
  padding: 0.6rem 0.4rem;
}
.credentials .copy {
  min-width: 5rem;
  white-space: nowrap;
}
@container (max-width: 23rem) {
  .credentials dd {
    flex-wrap: wrap;
  }
  .credentials dd > :first-child {
    flex: 0 0 100%;
    margin-block: 0.25rem;
  }
  .credentials button {
    flex: 1;
  }
}
dd bdi,
code {
  white-space: pre-wrap;
  flex: 1;
  min-width: 0;
}
.dates {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0.55rem;
  margin-top: 1.25rem;
  padding-inline: 0.25rem;
  font-size: 0.85rem;
}
.dates dd {
  text-align: right;
}
.feedback {
  color: var(--accent);
}
.feedback:not(:empty) {
  margin-top: 0.75rem;
}
.back {
  display: none;
}
@media print {
  .vault {
    display: none;
  }
}
form label,
form p {
  display: block;
  margin-top: 1.25rem;
}
form label {
  font-size: 0.9rem;
  font-weight: 600;
  margin-bottom: 0.25rem;
}
form label input {
  margin-top: 0.25rem;
  font: 1rem/1.6 var(--sans);
}
form p {
  background: var(--panel);
  border-left: 3px solid var(--accent);
  padding: 0.65rem 0.85rem;
}
.actions {
  margin-top: 1.25rem;
  justify-content: flex-end;
}
.save {
  background: var(--action-primary);
  color: var(--action-primary-text);
  padding: 0.85rem 1rem;
}
.save:hover:enabled {
  background: var(--action-primary-hover);
}
.credentials .copy.copied {
  background: var(--soft);
  border-color: var(--accent);
}
@media (max-width: 1000px) {
  .browser {
    display: block;
  }
  article {
    border: 0;
    padding: 0;
  }
  .list {
    height: auto;
    overflow: visible;
  }
  .item {
    padding-inline: 0.5rem;
  }
  .item[aria-current='true'] {
    background: transparent;
    box-shadow: none;
  }
  .item bdi {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .item::after {
    content: '';
    margin-left: auto;
    flex: none;
    width: 0.45rem;
    height: 0.45rem;
    border: solid var(--muted);
    border-width: 2px 2px 0 0;
    transform: rotate(45deg);
  }
  .opened .directory,
  .browser:not(.opened) article {
    display: none;
  }
  .back {
    display: block;
    margin-bottom: 1rem;
  }
}
@media (max-width: 1000px) and (min-height: 600px) {
  .tools {
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .list button,
  .empty button {
    scroll-margin-top: 9rem;
  }
}
</style>
