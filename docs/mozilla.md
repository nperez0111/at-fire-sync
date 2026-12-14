# Mozilla account sign-in: compatibility gate

**Blocked — keep AT sign-in as the default and Mozilla sign-in disabled.**
Mozilla [supports hosted accounts with self-hosted Sync storage][hosted].
That establishes the architecture, but not that AT Fire Sync can safely accept
the credentials Firefox sends. In particular, changing the destination of a
request does not change the intended recipient of its bearer token.

Reviewed 2026-12-14 against Mozilla's `fxa` (`431bf22`) and `syncstorage-rs`
(`fae99bd`), public discovery metadata and signing keys, and Firefox iOS 162
tests. This is a source review. No accounts, live tokens or devices were used.
The [existing AT-only results](guide.md#compatibility-and-limits) do not test this
mode. All four [roadmap gates](../ROADMAP.md#optional-mozilla-account-sign-in)
must pass before enabling it.

## 1. Routing — unproven

Firefox would sign in at `https://accounts.firefox.com` and manage Sync keys
through Mozilla. Only the Sync token server would change. The [token API][api]
receives a Mozilla OAuth bearer on `GET /1.0/sync/1.5` and returns separate
storage credentials and an `api_endpoint`. The operator therefore receives a
replayable secret even if verification is entirely local.

| Client       | Evidence                                                                                                                                              | Gate                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Desktop      | The [Docker guide][docker] sets `identity.sync.tokenserver.uri` to the full exchange URL. The [older guide][legacy] includes a `/token` mount prefix. | Confirm the actual path on each supported build, with no custom account autoconfiguration.                         |
| Android      | The guides describe different mobile menus and URL conventions.                                                                                       | Check whether the build appends the exchange path and whether the override survives restart.                       |
| iOS / iPadOS | The [iOS 162 test][ios] `testUsesStableDevWhenOnlyTheTokenServerIsOverridden` expects `https://stable.dev.lcip.org`.                                  | Token-only override is not evidence of production sign-in. Stop before entering credentials if the origin differs. |

For each release, use disposable profiles and accounts in an isolated test.
Record build, sign-in origin, exchange host/path and storage destination only.
Check initial sign-in, renewal, restart and forced exchange failure. Require
only the intended storage origin and no fallback to Mozilla storage. Do not
capture authorization headers, token responses or request dumps.

## 2. Identity verification — local signatures feasible, acceptance blocked

- **Format:** FxA's [grant code][grant] selects JWT issuance globally and by
  client ID; otherwise it returns a hex token. Public source does not establish
  production flags for every Firefox client. An opaque token cannot be verified
  locally. Reject it, malformed tokens and unsupported formats.
- **Recipient:** The [access-token issuer][access] uses `aud = [clientId,
  resource]` for an explicit resource, otherwise the configured Sync token
  server URL for `oldsync`. The [reference verifier][crypto] disables audience
  validation for Sync and does not check the issuer there. Neither the scope
  nor the Firefox client ID proves this service is the recipient. Require
  evidence of an issuer-supported audience for this deployment and enforce it.
  If Firefox only obtains tokens for Mozilla's server, this gate fails.
- **Signature and claims:** [Production discovery][discovery] names issuer
  `https://accounts.firefox.com` and a public [JWKS][keys]. FxA [signs][sign]
  with an issuer and key ID. Require an `at+JWT` access token, RS256 signature
  against the trusted issuer's signing key, exact issuer, expected audience,
  valid times including expiry, an independently confirmed Firefox `client_id`
  allowlist and exact `https://identity.mozilla.com/apps/oldsync` membership
  in the [comma-separated scope][native]. Reject ID tokens. Test bounded key
  caching, rotation, unknown `kid`, expired keys/cache and unavailable JWKS;
  never select a key URL supplied by a token.
- **Subject:** The reference verifier maps `sub` to the FxA UID. FxA's
  [subject generator][sub] can also produce client-specific or rotating IDs.
  Confirm stable, verified account UID semantics across supported clients and
  the linking flow. A matching string shape or email is insufficient.
- **Revocation:** A valid signature alone cannot establish current account
  status. FxA's [verification code][verify] distinguishes short-lived JWTs
  from database-backed tokens. Establish and test the acceptable revocation
  window, including outstanding storage credentials, before enabling access.

**No bearer forwarding.** The [native verifier][native] posts the token to
`/v1/verify` on decoding or invalid-key errors. Discovery also advertises
introspection, but [that route][introspect] looks up stored tokens and short
JWTs may never be stored. Endpoint availability does not establish safe
third-party verification. Do not proxy tokens to either endpoint, Mozilla
storage, the PDS or a linking page. Fail closed without issuing credentials
or touching a Space if any required proof is missing.

## 3. Account binding — unproven

Require independent proof of the verified Mozilla UID and AT OAuth authorization
for the DID and Space. Bind both identities and the initiating session to a
short-lived, single-use challenge; show both accounts for explicit confirmation
and consume the challenge atomically. Never auto-link on first Sync, email,
handle or a client-supplied UID. Test replay, concurrent redemption, swapped
accounts, conflicting links and unlinking. Unlink must invalidate outstanding
storage access, including after restart. Mozilla credentials confer no PDS rights.

## 4. Key changes and storage — unproven

The [token server's state checks][state] compare generation, key-change time
and client state against persisted values. `fxa-generation` is optional in
the issuer code. Require a proven transition rule; reject ambiguous or stale
changes rather than reusing a snapshot. Isolate Mozilla data by linked account
and key generation from AT-only data. Test password reset, rollback, revoked
devices, renewal and restart with two-way bookmark transfer. Verify that old
credentials cannot read or overwrite the new generation and AT-only snapshots
remain intact. Migration needs a separate design.

[hosted]: https://github.com/mozilla-services/syncstorage-rs/blob/fae99bda92c9cff3bc6cf3b00ac32054078dc37c/docs/src/mozilla-accounts.md
[api]: https://github.com/mozilla-services/syncstorage-rs/blob/fae99bda92c9cff3bc6cf3b00ac32054078dc37c/docs/src/tokenserver/tokenserver-api.md
[docker]: https://github.com/mozilla-services/syncstorage-rs/blob/fae99bda92c9cff3bc6cf3b00ac32054078dc37c/docs/src/how-to/how-to-run-with-docker.md
[legacy]: https://github.com/mozilla-services/syncstorage-rs/blob/fae99bda92c9cff3bc6cf3b00ac32054078dc37c/docs/src/how-to/how-to-run-sync-server.md
[ios]: https://github.com/mozilla-mobile/firefox-ios/blob/firefox-v162.0/firefox-ios/firefox-ios-tests/Tests/ClientTests/RustFirefoxAccountsContentServerTests.swift
[grant]: https://github.com/mozilla/fxa/blob/431bf2261567803271930e6c914a6d25143db882/packages/fxa-auth-server/lib/oauth/grant.js
[access]: https://github.com/mozilla/fxa/blob/431bf2261567803271930e6c914a6d25143db882/packages/fxa-auth-server/lib/oauth/jwt_access_token.js
[crypto]: https://github.com/mozilla-services/syncstorage-rs/blob/fae99bda92c9cff3bc6cf3b00ac32054078dc37c/tokenserver-auth/src/crypto.rs
[discovery]: https://accounts.firefox.com/.well-known/openid-configuration
[keys]: https://oauth.accounts.firefox.com/v1/jwks
[sign]: https://github.com/mozilla/fxa/blob/431bf2261567803271930e6c914a6d25143db882/packages/fxa-auth-server/lib/oauth/jwt.js
[native]: https://github.com/mozilla-services/syncstorage-rs/blob/fae99bda92c9cff3bc6cf3b00ac32054078dc37c/tokenserver-auth/src/oauth/native.rs
[sub]: https://github.com/mozilla/fxa/blob/431bf2261567803271930e6c914a6d25143db882/packages/fxa-auth-server/lib/oauth/jwt_sub.js
[verify]: https://github.com/mozilla/fxa/blob/431bf2261567803271930e6c914a6d25143db882/packages/fxa-auth-server/lib/oauth/token.js
[introspect]: https://github.com/mozilla/fxa/blob/431bf2261567803271930e6c914a6d25143db882/packages/fxa-auth-server/lib/routes/oauth/introspect.js
[state]: https://github.com/mozilla-services/syncstorage-rs/blob/fae99bda92c9cff3bc6cf3b00ac32054078dc37c/syncserver/src/tokenserver/extractors.rs
