<script setup lang="ts">
import type { PairPage } from '../../../shared/pair'
import PairAddress from '../../components/pair/Address.vue'
import PairScreen from '../../components/pair/Screen.vue'
import SetupValue from '../../components/setup/Value.vue'

const origin = useRuntimeConfig().public.origin.replace(/\/+$/, '')
const page = await usePageData<PairPage>('/api/pair')
</script>

<template>
  <PairScreen
    v-if="page.linked"
    :username="page.username"
    :binding="page.binding"
    :origin="origin"
  />
  <section v-else class="sheet">
    <h1>Connect Firefox before pairing</h1>
    <p>This account isn’t connected to Firefox on this server yet.</p>
    <p class="elsewhere">
      <strong>Already syncing elsewhere?</strong> Keep your recovery key. On your computer, open
      <strong>/pair</strong> on your original Sync server and sign in with the same account.
    </p>
    <section>
      <h2>1. Connect your computer here</h2>
      <p>Open the guide in Firefox and connect this account to this server.</p>
      <a class="pill primary" href="/setup">Open desktop setup guide</a>
      <PairAddress :origin="origin" path="/setup" />
      <p>
        Already set the account server?
        <a href="/setup#signin">See how to sign in from Firefox’s Sync settings</a>.
      </p>
      <p>
        Use your existing recovery key if prompted. If you’re new to Sync or just reset it, save the
        new key Firefox setup gives you.
      </p>
    </section>
    <section>
      <h2>2. On your phone or tablet</h2>
      <p>Follow your device’s guide to set the custom account server in Firefox.</p>
      <div class="guides">
        <a class="pill" href="/setup/ios">iPhone or iPad</a>
        <a class="pill" href="/setup/android">Android</a>
      </div>
      <SetupValue class="pair-address" id="pair-server" :text="origin" address />
    </section>
    <section>
      <h2>3. Scan the QR code</h2>
      <p>After Firefox connects, return to this address on your computer. Unlock Sync if asked.</p>
      <PairAddress :origin="origin" path="/pair" />
      <p>Scan the QR code with Firefox on your phone or tablet.</p>
      <p class="safety">
        <strong>Approve only if both screens show the same number.</strong>
        If they differ, cancel pairing.
      </p>
      <p>After approval, finish signing in on the mobile device.</p>
    </section>
  </section>
</template>

<style scoped>
.sheet {
  margin-top: clamp(1.25rem, 4vw, 3.5rem);
  overflow-wrap: anywhere;
}
h1 {
  font-size: clamp(2rem, 4vw, 3rem);
  margin: 0 0 0.85rem;
  text-wrap: balance;
}
.sheet section {
  border-top: 1px solid var(--line);
  margin-top: 1.4rem;
  padding-top: 1.4rem;
}
.elsewhere,
.safety {
  padding: 0.8rem 1rem;
  background: light-dark(#fff3e9, #382937);
  color: var(--ink);
  border-inline-start: 3px solid var(--action-primary);
}
h2 {
  font-size: 1.35rem;
  letter-spacing: -0.03em;
}
p {
  margin: 0.6rem 0 0.85rem;
}
.sheet .pair-address {
  margin-inline: 0;
  max-width: 100%;
}
.guides {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  margin-bottom: 0.85rem;
}
@media (max-width: 32rem) {
  .sheet {
    margin-block: 1rem 2rem;
    font-size: 0.95rem;
    line-height: 1.5;
  }
  h1 {
    font-size: 1.85rem;
  }
  h2 {
    font-size: 1.25rem;
  }
  .sheet section {
    margin-top: 1rem;
    padding-top: 1rem;
  }
  .pill {
    flex: 1 1 7rem;
    padding-inline: 0.55rem;
    text-align: center;
  }
  .pill.primary {
    width: 100%;
  }
}
</style>
