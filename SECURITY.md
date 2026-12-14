# Reporting a security issue

**Keep vulnerability details private.** This includes suspected exposure of
Sync data, recovery keys or credentials, access to another account, and
devices retaining access after disconnection.

1. Open [Security advisories](https://github.com/nperez0111/at-fire-sync/security/advisories).
   If **Report a vulnerability** is available, use it to submit a private report.
2. If the button is missing, use the public [Request a private contact](https://github.com/nperez0111/at-fire-sync/issues/new?template=security-contact.yml)
   form. Keep the default title and check the box. Wait for a private
   channel before sharing details. Don’t include a description in the title,
   comments, attachments or a public pull request.

## What to include privately

- The affected workflow, what you expected and the impact you observed.
- The server commit or image digest, if known, and relevant Firefox and OS versions.
- Minimal steps using disposable accounts, synthetic data and systems you
  control. If you encounter someone else’s data, stop and describe what
  happened without copying it.

Even in private, omit recovery keys, pairing codes and QR images, cookies,
tokens, authorization headers, OAuth URLs, real identifiers and browsing
data. Don’t attach raw logs, network captures, profiles or database backups.

## If a device or credential is exposed

Disconnect affected devices in **Account → Devices** on your server. If AT
access is also at risk, secure your AT account and revoke the service’s grant
at your provider. Revocation may take effect only after tokens expire.
Neither action erases downloaded data or changes a leaked recovery key.

Before considering a [Sync reset](docs/guide.md#lost-your-recovery-key),
secure the devices and server and back up your local data. Reset deletes the
synced copy and passkey backups. See the [trust model](docs/guide.md#trust-model)
for what each party can access.
