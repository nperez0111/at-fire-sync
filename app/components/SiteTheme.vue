<script setup lang="ts">
const themes = [
  {
    label: 'System',
    value: 'system',
    icon: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 18v3m-4 0h8',
  },
  { label: 'Dark', value: 'dark', icon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z' },
  {
    label: 'Light',
    value: 'light',
    icon: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  },
] as const
type Theme = (typeof themes)[number]['value']
const selected = ref<Theme>('system')

function apply(theme: Theme) {
  selected.value = theme
  document.documentElement.dataset.theme = theme
}

function choose(theme: Theme) {
  apply(theme)
  try {
    localStorage.setItem('theme', theme)
  } catch {
    // Keep this tab's choice when storage is disabled.
  }
}

function restore(event?: Event) {
  if (event instanceof StorageEvent && event.key && event.key !== 'theme') return
  try {
    const saved = localStorage.getItem('theme')
    apply(saved === 'light' || saved === 'dark' ? saved : 'system')
  } catch {
    // The browser's preferred scheme still works.
  }
}

onMounted(() => {
  restore()
  window.addEventListener('pageshow', restore)
  window.addEventListener('storage', restore)
})
onUnmounted(() => {
  window.removeEventListener('pageshow', restore)
  window.removeEventListener('storage', restore)
})
</script>

<template>
  <div id="theme" class="theme" role="radiogroup" aria-label="Theme">
    <label v-for="theme in themes" :key="theme.value" :title="theme.label">
      <input
        type="radio"
        name="theme"
        :aria-label="theme.label"
        :value="theme.value"
        :checked="selected === theme.value"
        autocomplete="off"
        @change="choose(theme.value)"
      />
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path :d="theme.icon" />
      </svg>
    </label>
  </div>
</template>

<style scoped>
.theme {
  display: inline-flex;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel);
}
label {
  position: relative;
  color: var(--muted);
}
input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
svg {
  display: block;
  width: 44px;
  height: 44px;
  padding: 12px;
  border-radius: 50%;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  fill: none;
}
.rail-theme {
  border: none;
  background: #101733;
  padding: 2px;
  border-radius: 7px;
}
.rail-theme svg {
  border-radius: 5px;
  padding: 13px;
}
@media (hover: hover) {
  label:hover svg {
    background: var(--soft);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .footer-theme svg {
    transition:
      color var(--motion-fast) var(--motion-ease),
      background-color var(--motion-fast) var(--motion-ease),
      box-shadow var(--motion-fast) var(--motion-ease);
  }
  input:checked + svg path {
    transform-origin: center;
    animation: theme-settle var(--motion-settle) var(--motion-ease);
  }
  @keyframes theme-settle {
    from {
      rotate: -15deg;
    }
  }
}
input:checked + svg {
  color: var(--focus);
  background: var(--soft);
  box-shadow: inset 0 0 0 1px var(--line);
}
input:focus-visible + svg {
  outline: 2px solid var(--focus);
}
.footer-theme input:active + svg {
  box-shadow: inset 0 0 0 2px currentColor;
}
.footer-theme input:checked + svg {
  box-shadow: inset 0 0 0 1px currentColor;
}
@media (forced-colors: active) {
  input:checked + svg {
    border: 3px solid CanvasText;
    padding: 9px;
  }
  input:focus-visible + svg {
    outline: 2px dashed Highlight;
    outline-offset: 2px;
  }
}
@media (scripting: none) {
  .theme {
    display: none;
  }
}
</style>
