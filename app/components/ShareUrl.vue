<script setup lang="ts">
import { ref } from 'vue'
import { type destinations, handoff, webLink } from '../../src/client/bookmark-links'

const props = defineProps<{ url: string; title: string }>()
const emit = defineEmits<{ close: [] }>()
const logos = {
  Bluesky: '/share/bluesky.svg',
  Semble: '/share/semble.svg',
  Kipclip: '/share/kipclip.png',
} satisfies Record<keyof typeof destinations, string>
const target = ref(props.url)
const input = ref<HTMLInputElement>()
const invalid = ref(false)

function share(name: keyof typeof logos) {
  const url = target.value.trim()
  if (!webLink(url)) {
    invalid.value = true
    input.value?.focus()
    return
  }
  window.open(handoff(name, url), '_blank', 'noopener,noreferrer,width=600,height=700')
  emit('close')
}
</script>
<template>
  <div class="share-url">
    <header>
      <h2 id="action-title">{{ title }}</h2>
      <button type="button" class="dismiss" aria-label="Close" autofocus @click="emit('close')">
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="m5 5 10 10M15 5 5 15"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </header>
    <input
      ref="input"
      aria-label="URL to send"
      v-model="target"
      type="url"
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck="false"
      :aria-invalid="invalid || undefined"
      :aria-describedby="invalid ? 'share-error' : undefined"
      @input="invalid = false"
    />
    <small v-if="invalid" id="share-error" role="alert">
      Enter an HTTP or HTTPS address without a username or password.
    </small>
    <div class="destinations">
      <button
        v-for="(logo, name) in logos"
        :key="name"
        type="button"
        :aria-label="`Continue to ${name}`"
        @click="share(name)"
      >
        <img :src="logo" alt="" width="32" height="32" />
        {{ name }}
      </button>
    </div>
    <small>Only the URL is sent to the service you choose.</small>
  </div>
</template>
<style scoped>
.share-url {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  color: var(--ink);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
h2 {
  margin: 0;
  font-size: 1.4rem;
  letter-spacing: -0.03em;
  line-height: 1.2;
}
input,
button {
  min-width: 0;
  min-height: 44px;
  border: 1px solid var(--line);
  border-radius: 0.6rem;
  background: var(--field);
  padding: 0.5rem 0.75rem;
  color: var(--ink);
  font: inherit;
}
button {
  cursor: pointer;
  font-weight: 600;
}
.share-url button.dismiss,
#library .share-url button.dismiss {
  display: grid;
  place-items: center;
  width: 44px;
  padding: 0;
  margin: -6px -10px -6px 0;
  color: var(--muted);
  border: none;
  background: transparent;
}
.destinations {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.destinations button,
#library .destinations button {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 16px 2px 12px;
  border-radius: 12px;
  font-size: 0.94rem;
}
img {
  object-fit: contain;
}
img[src='/share/kipclip.png'] {
  transform: scale(1.15);
}
.share-url button:hover,
#library .share-url button:hover {
  background: var(--soft);
}
small {
  color: var(--muted);
  font-size: 0.85rem;
  text-align: center;
}
[role='alert'] {
  color: var(--error);
}
</style>
