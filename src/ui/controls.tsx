export const newTab = { target: '_blank', rel: 'noopener noreferrer' } as const

export function Copy({ id, label = 'Copy' }: { id: string; label?: string }) {
  return (
    <button type="button" class="af-small" data-copy={id} aria-live="polite">
      {label}
    </button>
  )
}

export function Value({ id, text }: { id: string; text: string }) {
  return (
    <div class="af-value">
      <code id={id}>{text}</code>
      <Copy id={id} />
    </div>
  )
}

export type SetupProps = { origin: string }

export function SignInSteps() {
  return (
    <>
      <li>
        Sign in with your AT handle and approve the Spaces permissions for your private Firefox
        Space.
      </li>
      <li>
        <strong>First device:</strong> save the generated recovery key in your password manager. You
        can then add a passkey for faster unlocking.
      </li>
      <li>
        <strong>Additional device:</strong> use the same AT account and unlock Sync with your
        passkey or saved recovery key.
      </li>
    </>
  )
}
