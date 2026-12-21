# Contributing to AT Fire Sync

Reports from real devices, clearer setup instructions and focused fixes are
welcome. Start with the [compatibility matrix](docs/guide.md#compatibility-and-limits)
and [roadmap](ROADMAP.md) to see where more evidence would help.

**Suspect a vulnerability?** Follow [SECURITY.md](SECURITY.md) before posting
an issue, a patch or reproduction steps.

## Report a problem or a successful transfer

Use the [issue forms](https://github.com/nperez0111/at-fire-sync/issues/new/choose).
Include Firefox and OS versions, whether the server is hosted or self-hosted,
and whether you used manual sign-in or QR pairing. Describe the last step
that worked and what you saw next.

For a transfer test, use a disposable AT account and fresh Firefox profiles.
Create a bookmark for `https://example.org`, sync both devices and check the
receiving profile. Rename it there and check the change on the first device.
Record each direction separately, including any restart or sign-in prompt.

Keep the title, body and follow-up comments free of personal data. Replace
handles, DIDs, device names, private hosts and browsing details with fictional
examples. Never share keys, cookies, tokens, OAuth URLs, authorization headers,
pairing codes or QR images. Summarize errors instead of uploading screenshots,
raw logs, network captures, profiles or databases.

## Submit a change

Use Node.js 26 and the pnpm version pinned in `package.json`. Follow the
[development guide](docs/development.md) to install dependencies and run
`pnpm dev` with a disposable database. During iteration, run the closest test
file, for example `pnpm quick src/http/security.unit.test.ts`. Validation is
shared across worktrees; if busy, retry later. CI runs the full checks.
To reproduce them locally, run one at a time:

```sh
pnpm check
pnpm test
```

[Choose a focused test](docs/development.md#choosing-a-test) for the change.
CI checks the Docker image. Reserve Firefox ESR for issues that require a
real Firefox profile.

### Pull request checklist

- Keep the change focused. Include a regression test for behavior changes
  using synthetic fixtures.
- Review the [trust boundaries](docs/architecture.md#trust-boundaries) before
  changing authentication, logging or storage. Describe any effect on existing
  devices, stored snapshots or recovery.
- Update the relevant guide and [Unreleased notes](CHANGELOG.md#unreleased)
  for user-visible changes.
- In the pull request, explain the problem, how you verified the fix and
  which checks you couldn’t run. Distinguish simulated clients from tests on
  actual devices.
