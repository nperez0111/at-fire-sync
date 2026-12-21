<template>
  <a class="brand" href="/" aria-label="AT Fire Sync">
    <img width="44" height="44" alt="" src="/mark.svg" />
    <span>AT Fire Sync</span>
  </a>
</template>

<style scoped>
.brand {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  min-height: 44px;
  color: var(--ink);
  font: 760 clamp(1rem, 3vw, 1.28rem)/1 var(--sans);
  letter-spacing: -0.04em;
  white-space: nowrap;
  text-decoration: none;
}
.brand:hover {
  color: var(--accent);
}
img {
  width: clamp(34px, 6vw, 44px);
  height: auto;
}
@media (max-width: 30rem) {
  .brand.compact {
    width: 44px;
    justify-content: center;
  }
  .compact span {
    display: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  img {
    transition: transform 180ms ease-out;
  }
  .brand:hover img {
    transform: rotate(-12deg);
  }
}
</style>
