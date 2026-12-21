<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { SyncConflictError } from '../../../packages/client/index'
import type { Login } from '../../../src/client/passwords'
import { CollectionRefreshError } from '../../composables/useUnlockedCollection'
import CollectionTools from '../CollectionTools.vue'
import ResultSummary from '../ResultSummary.vue'
import SkippedRecords from '../SkippedRecords.vue'
import CollectionSearch from '../CollectionSearch.vue'
import LocalSearchHeading from '../LocalSearchHeading.vue'
import EmptyResults from '../EmptyResults.vue'
import ResultCount from '../ResultCount.vue'
import ResultPagination, { useResultPages } from '../ResultPagination.vue'

const props = defineProps<{
  logins: Login[]
  skipped: number
  save: (id: string, username: string, password: string) => Promise<void>
}>()
const query = ref('')
const order = ref<'site' | 'used' | 'changed'>('site')
const selected = ref<string>()
const opened = ref(false)
const directory = ref<HTMLElement>()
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
const { search, list, limit, resetPages, includeRow, move, showMore, backToTop } = useResultPages(
  matches,
  directory,
)
const active = computed(
  () => matches.value.find((login) => login.id === selected.value) ?? matches.value[0],
)
const editing = ref(false)
const saving = ref(false)
const username = ref('')
const replacement = ref('')
const visible = ref(false)
const credentialLabels = { username: 'Username', password: 'Password' }
type Credential = keyof typeof credentialLabels
const feedback = ref('')
const copied = ref<Credential>()
let copyTimer: ReturnType<typeof setTimeout>
let copyRequest = 0
function resetFeedback() {
  copyRequest++
  clearTimeout(copyTimer)
  copied.value = undefined
  feedback.value = ''
}
const failure = ref('')
const dateLabels = { used: 'Last used', changed: 'Password changed', created: 'Created' }
const calendar = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
let revealTimer: ReturnType<typeof setTimeout>
function hide() {
  clearTimeout(revealTimer)
  visible.value = false
}
function resetDetails() {
  hide()
  resetFeedback()
}
watch(replacement, (value) => {
  if (!value) hide()
})
function reveal() {
  if (visible.value) return hide()
  visible.value = true
  revealTimer = setTimeout(hide, 30000)
}
function leaveDetails(event: FocusEvent) {
  const article = event.currentTarget as HTMLElement
  if (event.relatedTarget instanceof Node && !article.contains(event.relatedTarget)) hide()
}
const hideEvents = ['blur', 'pagehide', 'beforeprint']
onMounted(() => {
  document.addEventListener('visibilitychange', hide)
  for (const event of hideEvents) window.addEventListener(event, hide)
})
onUnmounted(() => {
  resetDetails()
  document.removeEventListener('visibilitychange', hide)
  for (const event of hideEvents) window.removeEventListener(event, hide)
})
function select(id?: string) {
  resetDetails()
  selected.value = id
  opened.value = !!id
  if (id) void nextTick(focusDetails)
}
function focusDetails() {
  if (editButton.value && !editButton.value.disabled) editButton.value.focus()
  else heading.value?.focus()
}
function escape(event: KeyboardEvent) {
  if (event.isComposing || saving.value) return
  if (visible.value) {
    event.preventDefault()
    hide()
  } else if (editing.value) edit()
  else if (event.target === search.value?.input) search.value?.clear()
  else if (opened.value) back()
}
function back() {
  resetDetails()
  const row = list.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')
  opened.value = false
  void nextTick(() => (row ?? search.value)?.focus())
}
watch(
  [query, order],
  () => {
    select()
    resetPages()
  },
  { flush: 'sync' },
)
async function copy(login: Login, field: Credential) {
  resetFeedback()
  const request = copyRequest
  try {
    await navigator.clipboard.writeText(login[field])
    if (request !== copyRequest) return
    if (field === 'password') hide()
    copied.value = field
    feedback.value = `${credentialLabels[field]} copied.`
    copyTimer = setTimeout(resetFeedback, 2500)
  } catch {
    if (request === copyRequest) {
      const hint =
        field === 'password' && !visible.value
          ? 'Show the password to select and copy it manually.'
          : `Select and copy the ${field} manually.`
      feedback.value = `Clipboard unavailable. ${hint}`
    }
  }
}
function edit(login?: Login) {
  resetDetails()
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
    includeRow(index)
    select(login.id)
    feedback.value = 'Changes saved.'
  } catch (error) {
    failure.value =
      error instanceof CollectionRefreshError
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
  <section class="vault collection" aria-labelledby="password-title" @keydown.esc="escape">
    <LocalSearchHeading heading-id="password-title" title="Passwords" />
    <p v-if="failure" ref="alert" role="alert" tabindex="-1">
      {{ failure }} <a href="/passwords">Reload passwords</a>
    </p>
    <div class="browser" :class="{ opened: opened && active }">
      <div ref="directory" class="directory" :class="{ wide: !logins.length }">
        <CollectionTools v-if="logins.length" role="search">
          <CollectionSearch
            ref="search"
            v-model="query"
            placeholder="Site or username"
            aria-label="Search site or username"
            aria-describedby="password-title-privacy"
            :disabled="editing"
            @keydown.down="move($event, 1)"
            @keydown.enter="!$event.isComposing && matches[0] && select(matches[0].id)"
          />
          <ResultSummary>
            <ResultCount :count="matches.length" :unit="query.trim() ? 'match' : 'login'" />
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
          </ResultSummary>
        </CollectionTools>
        <SkippedRecords v-if="skipped">
          {{ skipped.toLocaleString() }} synced {{ skipped === 1 ? 'record is' : 'records are' }}
          unavailable and excluded from search.
        </SkippedRecords>
        <EmptyResults
          v-if="!logins.length"
          :title="skipped ? 'No logins to show' : 'No saved logins here yet'"
          :detail="skipped ? undefined : 'Turn on password sync in Firefox and sync again.'"
        />
        <EmptyResults
          v-else-if="!matches.length"
          class="padded"
          title="No matching logins"
          detail="Try a different site or username."
          clear
          @reset="search?.clear()"
        />
        <div v-else ref="list" class="list item-row-group item-row-divided">
          <button
            v-for="login in matches.slice(0, limit)"
            :key="login.id"
            class="item item-row"
            :class="{ selected: selected === login.id }"
            :aria-current="active?.id === login.id"
            :disabled="editing"
            @keydown.down="move($event, 1)"
            @keydown.up="move($event, -1)"
            @click="select(login.id)"
          >
            <span class="mark" aria-hidden="true">{{ login.site[0]?.toUpperCase() }}</span>
            <span class="identity">
              <bdi>{{ login.site }}</bdi>
              <small dir="auto">{{ login.username || 'No username' }}</small>
              <small v-if="order !== 'site'" class="stamp">
                {{ order === 'used' ? 'Used' : 'Changed' }}
                {{ login[order] ? calendar.format(login[order]) : '—' }}
              </small>
            </span>
          </button>
          <ResultPagination
            class="padded"
            :count="matches.length"
            :limit="limit"
            :disabled="editing"
            @more="showMore"
            @top="backToTop"
          >
            Show more logins
          </ResultPagination>
        </div>
      </div>
      <article v-if="active" @focusout="leaveDetails">
        <button v-if="!editing" class="back" @click="back">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 12H4m7-7-7 7 7 7" /></svg>
          {{ query.trim() ? 'Search results' : 'All logins' }}
        </button>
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
              class="reveal"
              :class="{ revealed: visible }"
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
          <template v-for="(label, field) in credentialLabels" :key="field">
            <dt>{{ label }}</dt>
            <dd class="row">
              <bdi v-if="field === 'username'">{{ active.username || 'No username' }}</bdi>
              <template v-else>
                <code v-if="visible" dir="ltr">{{ active.password }}</code>
                <code v-else aria-hidden="true">••••••••••••</code>
                <button
                  class="reveal"
                  :class="{ revealed: visible }"
                  :aria-label="visible ? 'Hide password' : 'Show password'"
                  @click="reveal"
                >
                  {{ visible ? 'Hide' : 'Show' }}
                </button>
              </template>
              <button
                v-if="field === 'password' || active.username"
                class="copy"
                :class="{ copied: copied === field }"
                :aria-label="`Copy ${field}`"
                @click="copy(active, field)"
              >
                <template v-if="copied === field">
                  Copied <span aria-hidden="true">✓</span>
                </template>
                <template v-else>Copy</template>
              </button>
            </dd>
          </template>
        </dl>
        <p :class="copied ? 'sr-only' : 'feedback'" role="status">{{ feedback }}</p>
        <dl v-if="!editing" class="dates">
          <template v-for="(label, field) in dateLabels" :key="field">
            <template v-if="active[field]">
              <dt>{{ label }}</dt>
              <dd>{{ calendar.format(active[field]) }}</dd>
            </template>
          </template>
          <template v-if="active.uses != null">
            <dt>Times used</dt>
            <dd>{{ active.uses }}</dd>
          </template>
        </dl>
      </article>
    </div>
  </section>
</template>

<style scoped>
.collection {
  max-width: 64rem;
  margin: auto;
  padding: clamp(1rem, 2vw, 1.75rem) clamp(1rem, 4vw, 3rem);
}
:where(.item-row) bdi,
:where(.item-row) small {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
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
[role='alert'] a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding-inline: 0.5rem;
  border-radius: 0.6rem;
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
.summary [role='status'] {
  color: var(--ink);
  font-weight: 600;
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
button:not(.item-row, .save):is(:hover, :focus-visible):enabled,
[role='alert'] a:is(:hover, :focus-visible) {
  background: var(--soft);
}
.vault button:not(.item-row, .save):enabled:active,
[role='alert'] a:active {
  background: var(--line);
}
.vault button:not(.item-row):focus-visible {
  outline-offset: 2px;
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
  scrollbar-gutter: stable;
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
.identity {
  min-width: 0;
  line-height: 1.35;
}
.item small {
  font-weight: 400;
  margin-top: 0.12rem;
}
.item .stamp {
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  color: var(--accent);
}
.item:is(:focus-visible, :enabled:active) .mark {
  color: var(--paper);
  background: var(--accent);
  border-color: var(--accent);
}
.vault .item:enabled:active {
  background-color: var(--line);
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
  width: 5.25rem;
  flex: none;
  gap: 0.2rem;
  white-space: nowrap;
}
.reveal {
  flex: none;
  min-width: 3.5rem;
  justify-content: center;
}
@container (max-width: 23rem) {
  .credentials dd {
    flex-wrap: wrap;
  }
  .credentials dd > :first-child {
    flex: 0 0 100%;
    margin-block: 0.25rem;
  }
  .credentials button,
  .credentials .copy {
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
  font-weight: 600;
  font-variant-numeric: tabular-nums;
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
.credentials .copy.copied,
.vault .reveal.revealed {
  background: var(--soft);
  border-color: var(--accent);
}
.credentials button:is(:hover, :focus-visible) {
  border-color: var(--accent);
}
@media (prefers-reduced-motion: no-preference) {
  button,
  .mark,
  [role='alert'] a {
    transition:
      background-color var(--motion-fast) var(--motion-ease),
      border-color var(--motion-fast) var(--motion-ease),
      color var(--motion-fast) var(--motion-ease),
      box-shadow var(--motion-settle) var(--motion-ease),
      translate var(--motion-fast) var(--motion-ease);
  }
  button:enabled:not(.item):active,
  .item:enabled:active .mark,
  [role='alert'] a:active {
    translate: 0 1px;
  }
  .copied span {
    animation: check var(--motion-settle) var(--motion-ease);
  }
  @keyframes check {
    from {
      opacity: 0;
      scale: 0.7;
    }
  }
}
@media (max-width: 1000px) {
  .collection {
    padding-top: 0.5rem;
  }
  .directory .tools {
    padding-block: 0.25rem;
  }
  .directory .summary {
    margin-top: 0.25rem;
    min-height: 1.65rem;
  }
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
    scrollbar-gutter: auto;
    padding-block: 0;
  }
  .item {
    padding: 0.65rem 0.5rem;
    gap: 0.65rem;
  }
  .item[aria-current='true']:not(.selected, :active, :focus-visible) {
    background: transparent;
    box-shadow: none;
  }
  .item bdi,
  .item:focus-visible small {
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
    display: flex;
    margin: 0 0 0.5rem -0.5rem;
  }
  .headline {
    align-items: flex-start;
  }
  .headline h2 {
    font-size: 1.25rem;
  }
  .credentials {
    margin-top: 1rem;
  }
}
@media (min-width: 23rem) and (max-width: 1000px) {
  .directory .tools {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.25rem 0.45rem;
    align-items: center;
  }
  .directory .summary {
    display: contents;
  }
  .summary [role='status'] {
    grid-area: 2 / 1 / 3 / -1;
    line-height: 1.65rem;
  }
  .summary select.control {
    grid-area: 1 / 2;
    padding-inline: 0.4rem;
  }
}
@media (max-width: 1000px) and (min-height: 600px) {
  .tools {
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .directory {
    --result-scroll-margin: 9rem;
  }
  .list button {
    scroll-margin-top: 9rem;
  }
}
</style>
