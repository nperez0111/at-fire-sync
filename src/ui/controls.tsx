import { asset } from './assets.ts'

export function GuideImage({
  file,
  width,
  height,
}: {
  file: string
  width: number
  height: number
}) {
  // The adjacent instruction describes the highlighted control.
  return (
    <img
      class="af-guide-image"
      src={asset(`guide-${file}`)}
      alt=""
      width={width}
      height={height}
      loading="lazy"
    />
  )
}

export const newTab = { target: '_blank', rel: 'noopener noreferrer' } as const

export function Copy({
  id,
  label = 'Copy',
  describedBy,
}: {
  id: string
  label?: string
  describedBy?: string
}) {
  return (
    <button
      type="button"
      class="af-small"
      data-copy={id}
      aria-describedby={describedBy}
      aria-live="polite"
    >
      {label}
    </button>
  )
}

export function Value({ id, text }: { id: string; text: string }) {
  return (
    <div class="af-value">
      <code id={id}>{text}</code>
      <Copy id={id} describedBy={id} />
    </div>
  )
}

export type SetupProps = { origin: string }

export function SignInSteps({ origin }: SetupProps) {
  return (
    <>
      <li>
        Check that the page opens at <strong>{origin}</strong>. Sign in with your Bluesky or other
        Atmosphere account and approve access to your private Firefox Space.
      </li>
      <li>
        Unlock Sync:
        <ul>
          <li>
            <strong>First device?</strong> Save the new recovery key in your password manager, then
            confirm you’ve saved it.
          </li>
          <li>
            <strong>Another device?</strong> Use the same Atmosphere account and unlock Sync with
            your passkey or saved recovery key.
          </li>
        </ul>
      </li>
      <li>
        Choose <strong>Connect this profile</strong> to finish signing in.
      </li>
    </>
  )
}
