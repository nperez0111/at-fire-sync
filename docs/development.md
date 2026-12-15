# Developing AT Fire Sync

Use Node.js 26 and the pinned pnpm version. Docker is required for the Firefox test.

```sh
npm install -g "$(node -p 'require("./package.json").packageManager')"
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
pnpm test:desktop
bash scripts/test-cluster.sh
pnpm exec tsx test/benchmark.ts
```

`check` runs TypeScript, lint and formatting checks. Vitest exercises the HTTP
handlers, simulated mobile clients, device revocation and storage failure cases.
The desktop test runs Firefox ESR in the offline `at-fire-sync-desktop` image with two populated profiles,
local TLS, a fixed DID and an in-memory Space. It seeds data before changing the
account server, checks encrypted storage and verifies that the receiving profile
keeps its existing bookmark alongside incoming bookmarks, history, logins and tabs.

Run `uv run test/mozilla.py -q -rs` to fetch the pinned Mozilla SyncStorage
suite and exercise the route handlers with local credentials. This bypasses the
production Nitro build. The current baseline is 60 passes, three skips and four
strict expected failures. See [the roadmap](../ROADMAP.md) for compatibility gaps.

For a [local Docker build](self-hosting.md#build-from-source), use `at-fire-sync:local`.
To run the Node build directly, export `ORIGIN` with your public HTTPS origin and
`DB_ENCRYPTION_KEY` with 64 hex digits. Generate it once with `openssl rand -hex 32`
and reuse it for the same database. Run
`HOST=127.0.0.1 PORT=8000 pnpm start`. Set `DB` to override the default
`unified.sqlite` path or use `DB=:memory:` for a disposable database. The server
generates the OAuth signing JWK and stores it encrypted in the database.

See [System architecture](architecture.md) for workflow ownership, credential lifetimes and storage guarantees.

| Directory                    | Responsibility                                                                |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `src/routes/`                | Nitro filesystem routes, one file per HTTP method and path                    |
| `src/app/`, `src/http/`      | Runtime composition, request handling, response and session policies          |
| `src/core/`                  | SQLite and PostgreSQL state, cryptography, locks and networking               |
| `src/oauth/`, `src/account/` | AT authorization, browser sign-in, pairing, settings and recovery             |
| `src/firefox/`               | Firefox credentials, grant lifecycle, devices and commands                    |
| `src/sync/`                  | SyncStorage 1.5 authentication, operations, batches and diagnostics           |
| `src/space/`                 | Personal Space policy, generation checks and snapshot publication             |
| `src/ui/`, `src/client/`     | Hono JSX pages, JSX DOM pairing controls, browser keys and Firefox WebChannel |
