<template>
  <footer class="foot wrap">
    <div>
      <SiteBrand />
      <small>Independent project. Not affiliated with Mozilla.</small>
    </div>
    <nav aria-label="Footer">
      <a href="/setup">Setup</a>
      <a href="/privacy">Privacy</a>
      <a href="/#faq">FAQ</a>
      <a href="https://github.com/nperez0111/at-fire-sync" rel="noreferrer">GitHub</a>
    </nav>
    <SiteTheme class="footer-theme" />
  </footer>
</template>

<style scoped>
.foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 1rem 1.5rem;
  padding-block: clamp(1.5rem, 4vw, 2.5rem);
  border-top: 1px solid var(--line);
  font-size: 0.9rem;
}
small {
  display: block;
  color: var(--muted);
  margin-top: 0.35rem;
}
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0 1.2em;
}
nav a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ink);
  text-decoration: none;
}
nav a:is(:hover, :focus-visible, :active) {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 0.38em;
}
@media (prefers-reduced-motion: no-preference) {
  nav a {
    transition: color var(--motion-fast) var(--motion-ease);
  }
}
@media (max-width: 60rem) {
  .foot {
    flex-direction: column;
    text-align: center;
  }
  nav {
    justify-content: center;
  }
}
@media (max-width: 32rem) {
  .foot nav {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: 100%;
    gap: 0 0.5rem;
  }
  nav a {
    justify-content: center;
  }
}
</style>
