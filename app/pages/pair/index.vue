<script setup lang="ts">
import type { PairPage } from '../../../shared/pair'
import PairScreen from '../../components/pair/Screen.vue'

const page = await usePageData<PairPage>('/api/pair')
</script>

<template>
  <PairScreen v-if="page.linked" :username="page.username" :binding="page.binding" />
  <section v-else class="sheet">
    <h1>Set up Sync first</h1>
    <p>
      On your computer, connect Firefox and save your recovery key. Then come back here to pair.
    </p>
    <a href="/connect">Connect Firefox</a> · <a href="/setup">Setup guide</a>
  </section>
</template>
