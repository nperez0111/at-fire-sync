# AT Fire Sync

AT Fire Sync connects stock Firefox to an AT Protocol account. The user's
personal Space is the source of truth for Sync data. SQL holds service state.

## Local development

- Other agents may share this checkout. Check `git status -sb` and preserve their work.
- Use Node 26 and the pinned pnpm. Reuse an existing preview when possible.
  For setup and `pnpm dev`, see [development](docs/development.md).
- For OAuth previews, reuse the same database and `DB_ENCRYPTION_KEY` for
  each origin across restarts. `DB=:memory:` loses the OAuth signing key on
  reload, and providers may reject the new key with `invalid_client`.
  On Paseo, use `~/.local/state/at-fire-preview-<port>/service.sqlite` and
  `key` in that private directory. Never print or commit the key. After a
  restart, check that `/jwks.json` still publishes the same public key.
- Prefer unit tests. `pnpm quick <file.test.ts> [-t 'name']` runs without Nuxt.
  A diff review is usually enough for docs.
- If validation is busy, leave it to the other agent and mention what you
  skipped. Leave full suites, builds and Docker image checks to CI. Run
  Firefox ESR and load tests only on explicit request.

## Vue styles

- Put component styles and their media queries in a `<style scoped>` block
  in the `.vue` file that renders the markup. Let parents handle layout and
  children style their own internals. Use `:deep()` sparingly.
- When several views share markup and styles, prefer a reusable component.
  Keep separate stylesheets for genuinely shared rules, and reserve
  `app/assets/css/base.css` for global defaults and design tokens.

## Data and privacy

Keep recovery keys and decrypted records in the browser. Keep secrets and
Sync data out of logs. Use disposable fixtures. Public previews, production
changes and writes to live Spaces need explicit approval.

See [architecture](docs/architecture.md) for authorization and storage guarantees,
the [user guide](docs/guide.md) for Firefox workflows and
[operations](docs/operations.md) for releases and recovery.
