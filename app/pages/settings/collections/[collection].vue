<script setup lang="ts">
import type { WorkspaceData } from '../../../../shared/settings'
import { shallowRef, ref } from 'vue'
import { collectionEditable } from '../../../../shared/collections'
import { openInspector } from '../../../../src/client/inspector'
import type { PreparedUnlock } from '../../../../src/client/library-unlock'
import Inspector from '../../../components/inspector/Inspector.vue'
import AccountBack from '../../../components/settings/AccountBack.vue'
import { collectionTitles } from '../../../components/settings/storage'
import UnlockPanel from '../../../components/unlock/Panel.vue'
import WorkspaceShell from '../../../components/workspace/Shell.vue'

const { params } = useRoute()
const collection = 'collection' in params ? String(params.collection) : ''
const account = await usePageData<WorkspaceData>('/api/settings/collections/' + collection)
const panel = ref<InstanceType<typeof UnlockPanel>>()
const unlockMode = ref<'temporary' | 'trusted'>()
type Session = Awaited<ReturnType<typeof openInspector>>
const view = shallowRef<{
  session: Session
  first: Awaited<ReturnType<Session['page']>>
  signal: AbortSignal
}>()

async function open(prepared: PreparedUnlock, signal: AbortSignal) {
  const session = await openInspector(prepared, collection, signal, () => {
    if (!signal.aborted)
      panel.value?.invalidate('Your sign-in changed. Reload this page to continue.')
  })
  signal.throwIfAborted()
  const first = await session.page()
  signal.throwIfAborted()
  view.value = { session, first, signal }
}

function lock() {
  view.value = undefined
}
</script>

<template>
  <WorkspaceShell v-bind="account" :unlock-mode="unlockMode">
    <div v-if="!unlockMode" class="return">
      <AccountBack href="/settings/account#data">Back to account data</AccountBack>
    </div>
    <UnlockPanel
      v-slot="{ trusted }"
      ref="panel"
      :account="account"
      :collection="collection"
      :title="collectionTitles.get(collection) ?? 'Custom collection'"
      :open="open"
      @lock="lock"
    >
      <Inspector
        v-if="view"
        :ref="
          (instance) => (unlockMode = instance ? (trusted ? 'trusted' : 'temporary') : undefined)
        "
        v-bind="view"
        :trusted="trusted"
        :collection="collection"
        :editable="collectionEditable(collection)"
        @lock="panel?.lock()"
        @invalidate="panel?.invalidate($event)"
      />
    </UnlockPanel>
  </WorkspaceShell>
</template>

<style scoped>
.return {
  width: min(92%, 74rem);
  margin: 0.75rem auto 0;
}
</style>
