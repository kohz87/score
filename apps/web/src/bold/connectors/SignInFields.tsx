import { useState, type RefObject } from 'react'
import { copyText } from '../../data/clipboard.ts'

/** The address a service sends people back to, which a client made by hand must be told. */
export function ReturnAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <p className="bold-connector-return">
      <span className="lab">Return address (redirect URI)</span>
      <code>{address}</code>
      <button
        type="button"
        className="btn sm"
        onClick={() => void copyText(address).then(setCopied)}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </p>
  )
}

/** The ID and the secret of a client a person made. The secret's field is read, not driven, as the password's is. */
export function ClientFields({
  kept,
  secretNeeded,
  id,
  onId,
  secret,
}: {
  /** The stored ID, which stays when both are left empty. */
  kept: string | null
  secretNeeded: boolean
  id: string
  onId: (id: string) => void
  secret: RefObject<HTMLInputElement | null>
}) {
  return (
    <>
      {kept !== null && (
        <p className="small">
          Stored: <code>{kept}</code>. Leave both fields empty to keep it.
        </p>
      )}
      <label>
        <span className="lab">Client ID</span>
        <input
          className="field mono"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={512}
          value={id}
          onChange={(event) => onId(event.target.value.trim())}
        />
      </label>
      <label>
        <span className="lab">
          {secretNeeded ? 'Client secret' : 'Client secret, if it has one'}
        </span>
        <input
          ref={secret}
          className="field"
          type="password"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={512}
        />
      </label>
    </>
  )
}

/** What was typed, for a request: nothing when the stored client stays. */
export const typedClient = (id: string, secret: HTMLInputElement | null) => ({
  ...(id === '' ? {} : { clientId: id }),
  ...(secret?.value ? { clientSecret: secret.value } : {}),
})
export const leaveTo = (address: string) => window.location.assign(address)
