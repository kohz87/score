import { GOOGLE_RIGHTS, type GoogleRight, type McpServer } from '@score/contract'
import { useRef, useState, type FormEvent } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { ClientFields, leaveTo, ReturnAddress, typedClient } from './SignInFields.tsx'
import { ALL_RIGHTS, GOOGLE_GUIDE, googleNow, noReturn, returnAddress } from './sign-in-model.ts'
import { startGoogle } from './sign-in-queries.ts'

/** Gmail and Google Calendar with one sign-in (prototype: “Connect Google”): make a key there, bring it back, choose. */
export function GoogleSignIn({
  servers,
  why = null,
  onClose,
  leave = leaveTo,
}: {
  servers: readonly McpServer[]
  why?: string | null
  onClose?: () => void
  leave?: (address: string) => void
}) {
  const now = googleNow(servers)
  const [rights, setRights] = useState<readonly GoogleRight[]>(now.rights)
  const [clientId, setClientId] = useState('')
  const secret = useRef<HTMLInputElement>(null)
  const form = useSecretForm('This sign-in is gone. Start it again.')
  const { origin } = window.location
  const stuck = noReturn(origin, 'google')
  const ready =
    !form.busy &&
    form.password !== '' &&
    rights.length > 0 &&
    (clientId !== '' || now.client !== null)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    const body = {
      ...typedClient(clientId, secret.current),
      ...{ rights: [...rights], password: form.password },
    }
    void form.send(() => startGoogle(body), leave)
    if (secret.current) secret.current.value = ''
  }
  return (
    <form
      className="bold-connector-form"
      data-protected="flex"
      aria-label="Connect Google"
      autoComplete="off"
      onSubmit={submit}
    >
      <h2>Connect Google</h2>
      <p>{why ?? 'One sign-in for Gmail and Google Calendar.'}</p>
      {stuck !== null ? (
        <p role="note">{stuck}</p>
      ) : (
        <ol className="bold-connector-steps">
          <li>
            <b>Make a key at Google</b>
            <p className="muted">
              Once, on one page. Follow “Personal mode onboarding” in Google’s guide: it makes a
              client of the kind “Web application”. On the way, tick “I agree to the Google API
              Services: User Data Policy”. Give the client this return address, and leave “Use this
              client for an AI-powered agent” on.
            </p>
            <p className="muted">
              While the client is in “Testing”, Google may ask for a new sign-in every seven days.
            </p>
            <ReturnAddress address={returnAddress(origin)} />
            <p>
              <a className="btn sm" href={GOOGLE_GUIDE} target="_blank" rel="noreferrer">
                Open Google’s guide
              </a>
            </p>
          </li>
          <li>
            <b>Bring the key back</b>
            <ClientFields
              {...{ kept: now.client, id: clientId, onId: setClientId, secret, secretNeeded: true }}
            />
          </li>
          <li>
            <b>Choose and sign in</b>
            <div className="bold-connector-ticks" role="group" aria-label="What agents may do">
              {ALL_RIGHTS.map((right) => (
                <label key={right} className="check">
                  <input
                    type="checkbox"
                    checked={rights.includes(right)}
                    onChange={({ target }) =>
                      setRights((all) =>
                        target.checked ? [...all, right] : all.filter((one) => one !== right),
                      )
                    }
                  />
                  {GOOGLE_RIGHTS[right].label}
                </label>
              ))}
            </div>
            <p className="small muted">
              Score lets no agent send mail. Google’s own page may still name sending, because it
              has no smaller permission for drafts. An event with guests can still make Google write
              to them. Mail and invitations are other people’s words: once they are read in a chat,
              Score’s own agents save nothing to their memory there. Hermes and coding agents keep a
              memory of their own.
            </p>
            <PasswordField {...form.field} />
          </li>
        </ol>
      )}
      <SettingRefusal problem={form.problem} />
      <div className="row wrap">
        {stuck === null && (
          <button type="submit" className="btn primary" disabled={!ready}>
            {form.busy ? 'Opening Google…' : 'Sign in with Google'}
          </button>
        )}
        {onClose && (
          <button type="button" className="btn ghost" disabled={form.busy} onClick={onClose}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
