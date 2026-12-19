# Developing AT Fire Sync

Always prefer the Nuxt dev server (`pnpm dev`) for development and previews.
In OpenCode, load the `dev-server-access` skill whenever starting or accessing
it. Reuse an existing preview when possible and use OpenCode Browse for
exploratory QA when connected.

Use Node.js 26 and the pinned pnpm version. For a local-only run, first ensure
`DATABASE_URL` is absent from the environment and `.env`; it overrides `DB`.

```sh
npm install -g "$(node -p 'require("./package.json").packageManager')"
pnpm install --frozen-lockfile
DB=:memory: ORIGIN=https://sync.example.org DB_ENCRYPTION_KEY="$(openssl rand -hex 32)" pnpm dev --host 127.0.0.1
```

Keep fixtures off personal Spaces. The example origin is a placeholder for
local checks. A public OAuth callback requires a reachable HTTPS origin.
In Paseo, `0.0.0.0` exposes the port to the internet without authentication.
Use it only for an authorized preview; existing approval covers that preview.
Follow the skill for the public URL, set `ORIGIN` to that HTTPS URL and
`__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` to its hostname for live reload.

## Verification

Run the regular checks separately from the dev server:

```sh
pnpm check
pnpm test
```

`check` runs TypeScript, lint and formatting checks. Vitest exercises the HTTP
handlers, simulated mobile clients, device revocation and storage failure cases.

For browser tests, install Chromium and its system dependencies once as in CI.
Omit `--with-deps` if the system dependencies are already installed.

```sh
pnpm exec playwright install --with-deps --only-shell chromium
pnpm test:browser
```

Reserve Docker builds for release and packaging checks or native Firefox
integration. `pnpm test:desktop` runs Firefox ESR in the offline
`at-fire-sync-desktop` image with two populated profiles,
local TLS, a fixed DID and an in-memory Space. It seeds data before changing the
account server, checks encrypted storage and verifies that the receiving profile
keeps its existing bookmark alongside incoming bookmarks, history, logins and tabs.

Run `uv run test/e2e/mozilla/run_syncstorage.py -q -rs` to fetch the pinned Mozilla SyncStorage
suite and exercise the route handlers with local credentials. This bypasses the
production Nitro build. The current baseline is 60 passes, three skips and four
strict expected failures. See [the roadmap](../ROADMAP.md) for compatibility gaps.

For a [local Docker build](self-hosting.md#build-from-source), use `at-fire-sync:local`.
To run the production Node bundle directly, first run `pnpm build`. This step
is unnecessary for `pnpm dev`. Export `ORIGIN` with your public HTTPS origin and
`DB_ENCRYPTION_KEY` with 64 hex digits. Generate it once with `openssl rand -hex 32`
and reuse it for the same database. Run
`HOST=127.0.0.1 PORT=8000 pnpm start`. Set `DB` to override the default
`unified.sqlite` path or use `DB=:memory:` for a disposable database. The server
generates the OAuth signing JWK and stores it encrypted in the database.

See [System architecture](architecture.md) for workflow ownership, credential lifetimes and storage guarantees.

| Directory                         | Responsibility                                                        |
| --------------------------------- | --------------------------------------------------------------------- |
| `app/`                            | Nuxt pages, layouts, Vue components, composables and global styles    |
| `shared/`                         | Contracts used by both pages and server handlers                      |
| `src/routes/`                     | Nitro protocol endpoints and website handlers under `src/routes/api/` |
| `src/app/`, `src/http/`           | Runtime composition, request handling, response and session policies  |
| `src/middleware/`, `src/plugins/` | Page dispatch, public origin and security headers                     |
| `src/core/`                       | SQLite and PostgreSQL state, cryptography, locks and networking       |
| `src/oauth/`, `src/account/`      | AT authorization, browser sign-in, pairing, settings and recovery     |
| `src/firefox/`                    | Firefox credentials, grant lifecycle, devices and commands            |
| `src/sync/`                       | SyncStorage 1.5 authentication, operations, batches and diagnostics   |
| `src/space/`                      | Personal Space policy, generation checks and snapshot publication     |
| `src/client/`                     | Browser keys, bookmark sessions and Firefox WebChannel                |
| `src/ui/`                         | Font and social preview generation                                    |

## Adding an interactive control

1. Start in `app/pages/`. Render useful content, links and ordinary forms
   on the server. Keep full-document navigation so each page gets its own
   Content Security Policy.
2. Follow `app/pages/settings/index.vue` for account data. Register the page
   in `src/middleware/pages.ts` and add its GET handler in `src/routes/api/`.
   Call `usePageData` with the matching `/api/` path and pass the result as props.
   Hydration reuses the result. Keep personalized models scoped to one request
   and serve them with `Cache-Control: no-store`. Never put recovery keys, unwrapped passkey
   material or decrypted records in HTML or the Nuxt payload.
3. Keep state in the owning component or a composable scoped to the page.
   Use props and events between components. Access browser APIs after mount
   or in event handlers. Cancel pending work and remove listeners on teardown;
   clear private data when the user locks the session.

## Choosing a test

Exercise the smallest boundary that exposes the outcome. For example, revoke
a device and try its old credentials again. Checking that a helper ran would
miss a credential that still works.

- Colocate `*.unit.test.ts` with the module in `app/`, `shared/` or `src/` for isolated
  input/output cases. Client package unit tests live in `packages/client/test/`.
- Colocate `*.browser.test.ts` with the UI in `app/`. `vitest.browser.config.ts`
  runs these separately in headless Chromium using Vitest Browser Mode.
- Use `test/integration/<domain>/` for workflows spanning modules. Share
  fixtures and harnesses in `test/support/`.
- After `pnpm build`, `node test/e2e/runtime/built-server.mjs` checks SSR and
  hydration data for leaks between two sessions and a signed-out request.
  For packaging, `bash scripts/test-image.sh at-fire-sync:local` runs the
  shared HTTP checks against the read-only image. Native Firefox flows live
  in `test/e2e/desktop/`.
- `test/e2e/mozilla/` checks upstream protocol compatibility and
  `bash scripts/test-cluster.sh` runs `test/e2e/cluster/` in isolated Node
  and PostgreSQL containers without building the application image.
- Use `pnpm exec tsx test/performance/benchmark.ts` for comparisons and
  `test/performance/load.ts` for [load scenarios](load.md). Compare remote
  calls and bytes alongside elapsed time.
