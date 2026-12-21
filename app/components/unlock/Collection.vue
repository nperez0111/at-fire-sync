<script setup lang="ts" generic="T extends object">
import { ref } from 'vue'
import type { WorkspaceData } from '../../../shared/settings'
import type { PreparedUnlock } from '../../../src/client/library-unlock'
import type { useUnlockedCollection } from '../../composables/useUnlockedCollection'
import WorkspaceShell from '../workspace/Shell.vue'
import UnlockPanel from './Panel.vue'

const props = defineProps<{
  account: WorkspaceData
  collection: string
  title: string
  session: ReturnType<typeof useUnlockedCollection<T>>
}>()
const panel = ref<InstanceType<typeof UnlockPanel>>()
const unlockMode = ref<'temporary' | 'trusted'>()

function open(prepared: PreparedUnlock, signal: AbortSignal) {
  return props.session.open(prepared, signal, (message) => panel.value?.invalidate(message))
}

function bindings(view: T, trusted: boolean) {
  return {
    ...view,
    ref(instance: unknown) {
      unlockMode.value = instance ? (trusted ? 'trusted' : 'temporary') : undefined
    },
  }
}
</script>

<template>
  <WorkspaceShell v-bind="account" :unlock-mode="unlockMode">
    <UnlockPanel
      v-slot="{ trusted }"
      ref="panel"
      :account="account"
      :title="title"
      :collection="collection"
      :open="open"
      @lock="session.lock"
    >
      <slot v-if="session.view.value" :view="bindings(session.view.value, trusted)" />
    </UnlockPanel>
  </WorkspaceShell>
</template>
