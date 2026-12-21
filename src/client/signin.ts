import { post, lastSync } from './form.js'
import { encode, scope, derive, encrypt } from './keys.js'
import { firefox, deliver } from './webchannel.js'
import { remember } from './session.js'
import { inspectTrust, savedRevision, trust } from './library-trust.ts'
import { bounded } from './bounded.ts'

export const newKey = () => Date.now() + '-' + encode(crypto.getRandomValues(new Uint8Array(64)))

export async function connectFirefox(
  value: string,
  onPrompt: (show: boolean) => void,
  signal: AbortSignal,
) {
  const key = /^(\d{13})-([\w-]{86})$/.exec(value)
  if (!key) throw Error('Autofill or paste the full recovery key you saved for this account.')
  const { proof, kid, k } = await derive(key)
  signal.throwIfAborted()
  const { transaction, mobile, promptHandle, did, ...account } = await post('/begin', {})
  // Pin the original revision before Firefox prompts. Lock in another tab
  // during connection must win, even if the request finishes later.
  const storage = AbortSignal.any([signal, AbortSignal.timeout(2000)])
  const original = did
    ? bounded(storage, () => savedRevision(did)).then(
        (revision) => ({ revision }),
        () => undefined,
      )
    : undefined
  signal.throwIfAborted()
  // Only the desktop warning uses the handle. Login and Sync keep the stable DID-based identity.
  const prompt = promptHandle ? { ...account, email: promptHandle } : account
  if (!mobile) onPrompt(true)
  if (!(await firefox('can_link_account', prompt, mobile?.platform))?.ok)
    throw Error(
      mobile
        ? 'Firefox cancelled sign-in.'
        : 'Firefox didn’t link this profile. If you created a new profile, continue setup there.',
    )
  signal.throwIfAborted()
  if (!mobile) onPrompt(false)
  const flow =
    mobile || (await firefox('oauth_flow_begin', { scopes: [scope, 'profile'] }, undefined))
  const jwe = await encrypt(flow, kid, k)
  signal.throwIfAborted()
  const { sessionToken, code, wrappingKey, workspace } = await post('/finish', {
    transaction,
    proof,
    kid,
    challenge: flow.code_challenge,
    jwe,
  })
  signal.throwIfAborted()
  const discard = await remember(key[0], wrappingKey)
  if (workspace?.did === did && workspace?.keyId === kid && workspace.trustBinding && original) {
    try {
      const state = await original
      if (state) {
        const save = AbortSignal.any([signal, AbortSignal.timeout(2000)])
        await bounded(save, async () => {
          const current = await inspectTrust(workspace)
          if (current.revision !== state.revision) {
            discard?.()
            return
          }
          if (!current.saved || current.paused) await trust(workspace, value, state.revision, save)
        })
      }
    } catch {
      // Storage restrictions or a concurrent lock must never block Firefox.
    }
  }
  signal.throwIfAborted()
  await deliver(account, sessionToken, code, flow.state, mobile?.platform)
  return !!mobile
}

export async function watchSync(signal: AbortSignal, report: (text: string) => void) {
  const deadline = Date.now() + 90000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    if (signal.aborted) return
    const latest = await lastSync()
    if (signal.aborted) return
    if (latest) {
      location.replace('/settings')
      return
    }
  }
  report(
    'Still waiting for the first sync. Keep Firefox open and check its Sync settings. If available, choose Sync Now, then open Overview.',
  )
}
