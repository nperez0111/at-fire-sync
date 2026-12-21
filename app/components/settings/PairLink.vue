<script setup lang="ts">
defineProps<{ phone?: boolean }>()
</script>

<template>
  <a class="pair" :class="phone ? 'af-small' : 'qr'" href="/pair">
    <svg aria-hidden="true" width="20" height="20" :viewBox="phone ? '0 0 24 24' : '0 0 20 20'">
      <path
        v-if="phone"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
        d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM17.5 14v7M14 17.5h7"
      />
      <g v-else fill="currentColor">
        <path
          fill-rule="evenodd"
          d="M1 1h8v8H1zM3 3v4h4V3zM11 1h8v8h-8zM13 3v4h4V3zM1 11h8v8H1zM3 13v4h4v-4z"
        />
        <path
          d="M4 4h2v2H4zM14 4h2v2h-2zM4 14h2v2H4zM11 11h4v2h-2v2h-2zM17 11h2v4h-2zM15 15h2v2h-2zM11 17h4v2h-4zM17 17h2v2h-2z"
        />
      </g>
    </svg>
    {{ phone ? 'Pair a phone' : 'Pair via QR' }}
  </a>
</template>

<style scoped>
.pair.af-small {
  gap: 6px;
}
.pair.qr {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  min-width: min(100%, 10.5rem);
  justify-content: center;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--paper);
  color: var(--ink);
  font: 650 14px/1.35 var(--sans);
  text-align: center;
  text-decoration: none;
}
.qr svg {
  flex: none;
}
.pair.qr:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}
@media (hover: hover) {
  .pair.qr:hover {
    background: var(--soft);
    border-color: var(--accent);
    text-decoration: none;
  }
}
</style>
