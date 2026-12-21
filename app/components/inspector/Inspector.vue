<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { collectionHref } from '../../../shared/collections'
import { CollectionConflictError } from '../../../src/client/collections/errors'
import {
  customCollection,
  editableRecord,
  protectedMessage,
  reviewDraft,
  changeSummary,
  type openInspector,
} from '../../../src/client/inspector'
import Timestamp from '../settings/Timestamp.vue'
import AccountBack from '../settings/AccountBack.vue'
import CopyId from './CopyId.vue'
import { collectionTitles } from '../settings/storage'

type Session = Awaited<ReturnType<typeof openInspector>>
type Page = Awaited<ReturnType<Session['page']>>
const { collection, editable, session, first, signal, trusted } = defineProps<{
  collection: string
  editable: boolean
  trusted: boolean
  session: Session
  first: Page
  signal: AbortSignal
}>()
const emit = defineEmits<{ invalidate: [message: string]; lock: [] }>()
const page = shallowRef(first)
const offsets = ref<(string | undefined)[]>([undefined])
const paginated = computed(() => offsets.value.length > 1 || !!page.value.next)
const unreadable = computed(
  () => page.value.records.filter((row) => row.error && row.error !== protectedMessage).length,
)
const selected = ref(0)
const record = computed(() => page.value.records[selected.value])
const original = computed(() =>
  record.value && !record.value.error ? JSON.stringify(record.value.value, null, 2) : '',
)
const draft = ref(original.value)
const dirty = computed(() => draft.value !== original.value)
const reviewing = ref(false)
const custom = computed(() => customCollection(collection))
const accepted = ref(false)
const busy = ref('')
const notice = ref('')
const failure = ref('')
const stale = ref(false)
const heading = ref<HTMLElement>()
const records = ref<HTMLElement>()
const pageContext = ref<HTMLElement>()
const before = ref<HTMLElement>()
const after = ref<HTMLElement>()
const confirmation = ref<HTMLElement>()
watch(reviewing, () => heading.value?.focus(), { flush: 'post' })
const canEdit = computed(() => editable && !stale.value && editableRecord(record.value))
const canMove = computed(() => !busy.value && !dirty.value && !stale.value)
const confirmDisabled = computed(() => !!busy.value || (custom.value && !accepted.value))

watch(dirty, (changed, _, cleanup) => {
  if (!changed) return
  function warn(event: BeforeUnloadEvent) {
    event.preventDefault()
    event.returnValue = true
  }
  window.addEventListener('beforeunload', warn)
  cleanup(() => window.removeEventListener('beforeunload', warn))
})

const parsed = computed(() => reviewDraft(collection, record.value, draft.value, original.value))
const summary = computed(
  () => parsed.value.value && changeSummary(record.value, parsed.value.value, custom.value),
)

function review() {
  accepted.value = false
  reviewing.value = true
}

function jumpToActions() {
  // The warning and buttons together can be taller than a zoomed viewport.
  confirmation.value?.focus({ preventScroll: true })
  confirmation.value?.scrollIntoView({ block: 'end' })
}

function select(index: number) {
  selected.value = index
  draft.value = original.value
  reviewing.value = false
  notice.value = ''
}

function focusCurrentRecord() {
  const current = records.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')
  current?.focus({ preventScroll: true })
  current?.scrollIntoView({ block: 'center' })
}

function jumpToRecord() {
  heading.value?.focus({ preventScroll: true })
  heading.value?.scrollIntoView({ block: 'start' })
}

async function move(to: (string | undefined)[]) {
  if (!canMove.value) return
  const trigger = document.activeElement
  await load(to)
  await nextTick()
  const focused = document.activeElement
  if (signal.aborted || (focused !== document.body && focused !== trigger)) return
  // A slow request disables the focused button. Keep it for repeat paging
  // when possible, or land just before the remaining controls.
  if (trigger instanceof HTMLButtonElement && trigger.isConnected && !trigger.disabled)
    trigger.focus()
  else pageContext.value?.focus()
}

async function load(to: (string | undefined)[], savedId?: string) {
  busy.value = savedId === undefined ? 'Loading records…' : 'Saved. Reloading records…'
  failure.value = ''
  notice.value = ''
  try {
    const result = await session.page(to.at(-1))
    if (signal.aborted) return
    offsets.value = to
    page.value = result
    if (savedId === undefined) return select(0)
    const savedIndex = result.records.findIndex((row) => row.id === savedId)
    select(Math.max(savedIndex, 0))
    notice.value =
      'Saved to your Space. The collection reloaded from the first page. ' +
      (savedIndex >= 0 ? 'Your saved record is selected.' : 'Your saved record isn’t on this page.')
  } catch (error) {
    if (signal.aborted) return
    if (savedId !== undefined)
      return emit(
        'invalidate',
        'Saved, but the collection couldn’t reload. Unlock again to see the latest records.',
      )
    if (error instanceof CollectionConflictError) {
      stale.value = true
      failure.value =
        'Sync changed. Reload the collection to see the latest records before editing.'
    } else {
      failure.value = 'Couldn’t load that page. Check your connection and try again.'
    }
  } finally {
    busy.value = ''
  }
}

async function save() {
  if (
    !reviewing.value ||
    confirmDisabled.value ||
    !canEdit.value ||
    !dirty.value ||
    parsed.value.error ||
    signal.aborted
  )
    return
  busy.value = 'Saving…'
  failure.value = ''
  const savedId = record.value.id
  try {
    await session.save(savedId, parsed.value.value)
  } catch (error) {
    if (!signal.aborted) {
      stale.value = true
      const reason =
        error instanceof CollectionConflictError
          ? 'Sync changed. Your edit wasn’t saved.'
          : 'Save unconfirmed. Check the record fields and size.'
      failure.value =
        reason +
        (trusted
          ? ' Reload the collection to check the latest version.'
          : ' Lock and unlock again to check the latest version.')
    }
    busy.value = ''
    return
  }
  if (signal.aborted) return
  await load([undefined], savedId)
}
</script>

<template>
  <section class="inspector" aria-labelledby="collection-name">
    <AccountBack href="/settings/account#data">Back to account data</AccountBack>
    <header>
      <span>Record inspector</span>
      <h1 id="collection-name">{{ collectionTitles.get(collection) ?? 'Custom collection' }}</h1>
      <CopyId aria-live="polite" label="Collection ID" :value="collection" />
    </header>
    <p v-if="record && unreadable === page.records.length">
      None of the records on this page could be read.
    </p>
    <p v-else-if="unreadable">
      Some records on this page couldn’t be read. You can still inspect the others.
    </p>
    <p role="status">{{ busy || notice }}</p>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <a v-if="stale && !dirty" class="pill" :href="collectionHref(collection)">Reload collection</a>
    <button v-else-if="stale && trusted" class="pill" @click="select(selected)">
      Discard draft
    </button>
    <button v-else-if="stale" class="pill" @click="emit('lock')">Discard and lock</button>
    <div :class="record ? 'workspace' : 'empty'">
      <nav aria-label="Collection records">
        <template v-if="!record && !busy && !failure">
          <img
            v-if="!paginated"
            class="art-arrival"
            :src="'/illustrations/empty-records.svg'"
            width="144"
            height="96"
            alt=""
          />
          <h2 aria-live="polite">
            {{ paginated ? 'No records on this page' : 'This collection is empty' }}
          </h2>
          <p v-if="paginated">Check another page or return to your collections.</p>
          <p v-else>
            On the device with your data, choose <strong>Sync Now</strong> in Firefox. Then reload
            this page.
          </p>
        </template>
        <div v-if="record || paginated" class="pager">
          <p ref="pageContext" class="context" tabindex="-1" aria-live="polite" aria-atomic="true">
            {{ paginated ? `Page ${offsets.length} ·` : '' }}
            {{ page.records.length }} {{ page.records.length === 1 ? 'record' : 'records' }}
          </p>
          <button
            v-if="paginated && (record || offsets.length > 1)"
            :disabled="!canMove || offsets.length === 1"
            @click="move(offsets.slice(0, -1))"
          >
            Previous
          </button>
          <button
            v-if="paginated && (record || page.next)"
            :disabled="!canMove || !page.next"
            @click="move([...offsets, page.next])"
          >
            Next
          </button>
        </div>
        <button v-if="record" class="skip" @click="jumpToRecord">Jump to selected record ↓</button>
        <div
          v-if="record"
          ref="records"
          :key="offsets.length"
          class="records item-row-group item-row-divided"
        >
          <button
            v-for="(row, index) in page.records"
            :key="row.id"
            class="item-row"
            :aria-current="index === selected"
            :disabled="!!busy || dirty"
            @click="select(index)"
          >
            <code>{{ row.id }}</code>
            <small
              ><template v-if="row.error"
                >{{ row.error === protectedMessage ? 'Protected' : 'Unreadable' }} · </template
              ><Timestamp :seconds="row.modified"
            /></small>
          </button>
        </div>
      </nav>
      <article v-if="record" aria-labelledby="record-heading">
        <div class="record-heading">
          <h2 id="record-heading" ref="heading" tabindex="-1">
            {{ reviewing ? 'Review changes' : 'Record details' }}
          </h2>
          <button v-if="!busy && !dirty" class="skip" @click="focusCurrentRecord">
            Back to list
          </button>
        </div>
        <div class="record-id" aria-live="polite">
          <CopyId :key="record.id" label="Record ID" :value="record.id" />
        </div>
        <small>
          Modified <Timestamp :seconds="record.modified" /> ·
          <span class="mode">{{ canEdit ? 'Editable JSON' : 'Read only' }}</span>
        </small>
        <p v-if="record.error === protectedMessage" class="protected">
          Protected record. Encryption key material is hidden.
        </p>
        <p v-else-if="record.error" role="alert">
          This record couldn’t be decrypted or read. Editing is unavailable.
        </p>
        <template v-else-if="reviewing">
          <p class="summary">{{ summary }}</p>
          <div class="jumps" role="group" aria-label="Jump to">
            <button class="pill" @click="before?.focus()">Original</button>
            <button class="pill" @click="after?.focus()">Proposed</button>
            <button v-if="!stale" class="pill" @click="jumpToActions">Actions</button>
          </div>
          <div class="comparison">
            <div>
              <h3 ref="before" tabindex="-1">Original</h3>
              <pre tabindex="0" aria-label="Original JSON" role="region">{{ original }}</pre>
            </div>
            <div>
              <h3 ref="after" tabindex="-1">Proposed</h3>
              <pre tabindex="0" aria-label="Proposed JSON" role="region">{{
                parsed.formatted
              }}</pre>
            </div>
          </div>
          <div
            v-if="!stale"
            ref="confirmation"
            class="review-controls"
            tabindex="-1"
            role="group"
            aria-label="Save actions"
          >
            <p>
              This replaces the record in your Space and syncs to your devices. Incorrect data can
              break Sync.
            </p>
            <label v-if="custom" class="acknowledge">
              <input v-model="accepted" type="checkbox" :disabled="!!busy" />
              I understand there’s no schema validation for {{ collection }}. I’ve checked the
              fields and their values.
            </label>
            <div class="actions">
              <button class="pill" :disabled="!!busy" @click="reviewing = false">
                Back to editing
              </button>
              <button class="pill primary" :disabled="confirmDisabled" @click="save">
                Confirm save
              </button>
            </div>
          </div>
        </template>
        <template v-else-if="canEdit">
          <p class="warning" id="consequences">
            Saving replaces this record on your synced devices. Invalid data can break Sync. Your
            draft stays in this tab. Locking or leaving this page clears the draft.
            <span v-if="collection === 'spaces'">
              Related Zen records won’t update automatically. Changing links can leave tabs or
              folders disconnected.
            </span>
          </p>
          <label for="draft">Record JSON</label>
          <textarea
            id="draft"
            v-model="draft"
            :key="record.id"
            :readonly="!!busy"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            :aria-invalid="dirty && !!parsed.error"
            aria-describedby="consequences hint"
          />
          <p id="hint" aria-live="polite">
            {{
              dirty
                ? parsed.error || 'Unsaved changes. Review or discard before switching records.'
                : 'Keep the record ID unchanged.'
            }}
          </p>
          <div class="actions">
            <button class="pill primary" :disabled="!dirty || !!parsed.error" @click="review">
              Review changes
            </button>
            <button class="pill" :disabled="!dirty" @click="select(selected)">
              Discard changes
            </button>
          </div>
        </template>
        <pre v-else tabindex="0" aria-label="Record JSON" role="region">{{ original }}</pre>
      </article>
    </div>
  </section>
</template>

<style scoped>
.inspector {
  container-type: inline-size;
  width: min(92%, 74rem);
  margin: 0.75rem auto 2rem;
  min-width: 0;
  overflow-wrap: anywhere;
  font: 15px/1.5 var(--sans);
}
header {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
  margin-block: 0.25rem 0.75rem;
}
header > span {
  flex-basis: 100%;
  color: var(--muted);
  font-size: 14px;
  font-weight: 600;
}
h1 {
  font-size: 1.75rem;
  letter-spacing: -0.035em;
}
h2 {
  font-size: 1.35rem;
}
.context,
.warning,
.protected {
  font-size: 0.9rem;
}
.warning,
.protected {
  background: var(--soft);
  border-radius: 0.75rem;
  padding: 0.8rem 1rem;
}
.warning,
.protected,
.summary,
[role='alert'],
[role='status']:not(:empty) {
  margin-top: 1rem;
}
.summary,
.context,
label[for='draft'] {
  font-weight: 650;
}
.context {
  padding-block: 0.65rem;
  margin-right: auto;
  color: var(--ink);
}
.jumps {
  display: none;
}
[tabindex='-1'] {
  scroll-margin-block: 1rem;
}
.pager,
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.actions,
label,
pre,
.comparison {
  margin-block: 1rem;
}
small,
#hint,
.pager {
  color: var(--muted);
  font-size: 0.85rem;
}
[role='alert'],
[aria-invalid='true'] + #hint {
  color: var(--error);
}
[role='alert'] {
  padding: 0.75rem;
  border-inline-start: 3px solid;
  background: color-mix(in srgb, var(--error) 7%, var(--panel));
}
textarea[aria-invalid='true'] {
  border-color: var(--error);
}
.workspace,
.comparison {
  display: grid;
  align-items: start;
}
.workspace {
  grid-template-columns: minmax(16rem, 30%) minmax(0, 1fr);
  margin-block: 0.75rem;
  gap: clamp(14px, 2cqi, 22px);
}
.comparison {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.4rem;
}
nav,
article,
pre,
textarea {
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 1rem;
}
article {
  padding: clamp(14px, 2cqi, 24px);
  min-width: 0;
}
.record-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.skip {
  background: transparent;
  color: var(--accent);
  font: 600 0.85rem var(--sans);
  text-decoration: underline;
  text-underline-offset: 3px;
  padding: 0.5rem;
  min-height: 44px;
  border: none;
  cursor: pointer;
  overflow-wrap: anywhere;
}
nav .skip {
  width: 100%;
  text-align: left;
  padding-inline: 0.9rem;
  border-bottom: 1px solid var(--line);
}
.mode {
  color: var(--ink);
  font-weight: 600;
}
article h2 {
  letter-spacing: -0.02em;
}
article > :last-child,
.review-controls .actions {
  margin-bottom: 0;
}
.review-controls > p {
  font-weight: 600;
}
.pager {
  padding: 4px 6px 4px 0.9rem;
  gap: 0.25rem;
}
.workspace .pager {
  border-bottom: 1px solid var(--line);
}
.pill {
  min-height: 44px;
  font-size: 15px;
  padding: 10px 16px;
  text-align: center;
}
.empty nav {
  margin-block: 1.5rem;
  padding: clamp(1rem, 4vw, 2rem);
  display: grid;
  justify-items: start;
  gap: 0.75rem;
}
.empty p {
  color: var(--muted);
  max-width: 55ch;
}
.empty img {
  max-width: 100%;
  height: auto;
}
@container (min-width: 38rem) {
  .empty img {
    grid-row: 1 / span 3;
    align-self: center;
    margin-inline-end: 0.75rem;
  }
  .empty nav:has(img) {
    grid-template-columns: auto minmax(0, 1fr);
  }
}
.empty .pager {
  padding: 0;
  justify-content: start;
}
.pager button {
  background: transparent;
  outline-offset: -4px;
  border-radius: 10px;
}
.pager button:enabled:is(:hover, :focus-visible),
.skip:is(:hover, :focus-visible),
.records button:enabled:focus-visible {
  background: var(--soft);
}
.skip:is(:hover, :focus-visible) {
  text-decoration-thickness: 2px;
}
.records button:enabled:is(:hover, :focus-visible) code {
  color: var(--accent);
}
.records button:disabled:not([aria-current='true']) {
  color: var(--muted);
}
.pager button:disabled {
  color: var(--muted);
}
.empty button {
  border: 1px solid var(--line);
  border-radius: 2rem;
  background: var(--field);
}
.acknowledge {
  padding: 0.8rem;
  border-radius: 0.7rem;
  background: var(--soft);
  cursor: pointer;
}
.acknowledge input {
  width: 1.1rem;
  height: 1.1rem;
  vertical-align: middle;
  accent-color: var(--accent);
}
nav button {
  color: var(--accent);
  font: 600 0.85rem var(--sans);
  border: none;
  padding: 0.7rem;
  cursor: pointer;
  min-height: 44px;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.records {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: 4px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  max-height: 60dvh;
}
.records button {
  text-align: left;
  width: 100%;
  color: inherit;
  padding: 0.75rem;
}
.records code {
  font-size: 14px;
}
.records small {
  margin-top: 3px;
  font-weight: 450;
}
small,
label {
  display: block;
}
.records button[aria-current='true'] {
  background: var(--soft);
  color: var(--accent);
  box-shadow: inset 4px 0 var(--accent);
}
@media (forced-colors: active) {
  .records button[aria-current='true'] {
    position: relative;
  }
  .records button[aria-current='true']::before {
    content: '';
    position: absolute;
    inset-block: 20%;
    inset-inline-start: 6px;
    border-inline-start: 4px solid Highlight;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .skip,
  .pager button,
  .actions button {
    transition:
      background-color 160ms ease-out,
      opacity 160ms ease-out;
  }
  .records code {
    transition: color 160ms ease-out;
  }
  h1 {
    animation: heading-settle 160ms var(--motion-ease);
  }
  .jumps,
  .review-controls {
    animation: review-enter 150ms var(--motion-ease);
  }
  @keyframes heading-settle {
    from {
      transform: translateY(4px);
    }
  }
  @keyframes review-enter {
    from {
      opacity: 0;
    }
  }
}
button:disabled {
  cursor: default;
}
.pager button:disabled,
.pill:disabled {
  opacity: 0.5;
}
textarea,
pre {
  box-sizing: border-box;
  min-width: 0;
  padding: 1rem;
  width: 100%;
  color: var(--ink);
  font:
    1rem/1.5 ui-monospace,
    monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--field);
  overflow: auto;
  max-height: 60dvh;
}
textarea {
  border-color: var(--border);
  height: 42dvh;
  resize: vertical;
}
h3 {
  font-size: 1rem;
  letter-spacing: normal;
}
@container (max-width: 56rem) {
  .jumps {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .jumps button {
    padding: 0.5rem 0.75rem;
    overflow-wrap: anywhere;
  }
  .comparison {
    grid-template-columns: minmax(0, 1fr);
  }
}
@container (max-width: 42rem) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .records {
    max-height: max(7rem, 20dvh);
  }
  .records button {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 2px 8px;
    padding: 0.65rem 0.75rem;
  }
  article {
    padding: 14px;
  }
  textarea,
  pre {
    padding: 12px;
    border-radius: 10px;
    font-size: 16px;
  }
  .record-id {
    margin-bottom: 4px;
  }
  .warning,
  .protected {
    padding: 0.65rem;
  }
}
@container (max-width: 26rem) {
  .pill:not(.jumps button) {
    width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .pill,
  .jumps button,
  .pager button {
    padding-inline: 0.5rem;
  }
  .jumps button {
    flex: 1 1 auto;
  }
}
</style>
