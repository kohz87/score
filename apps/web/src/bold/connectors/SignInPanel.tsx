import type { McpServer } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../../data/api.ts'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { settingProblem } from '../setting-problem.ts'
import { useSecretForm } from '../use-secret-form.ts'
import { GoogleSignIn } from './GoogleSignIn.tsx'
import { ClientFields, leaveTo, ReturnAddress, typedClient } from './SignInFields.tsx'
import { connectorsQuery } from './connector-queries.ts'
import { coversLine, leadsLine, noReturn, returnAddress, troubleLine } from './sign-in-model.ts'
import { startSignIn, useSignOut } from './sign-in-queries.ts'

const GONE = 'This connector is gone. It was removed somewhere else.'
const AGAIN =
  'The service no longer takes this sign-in. Until you sign in again its tools do nothing.'

/** The sign-in of one connector (RT.R3-10): where it stands, how to begin it and how to end it. */
export function SignInPanel({
  server,
  servers,
  leave = leaveTo,
}: {
  server: McpServer
  /** All of them: Google's share one sign-in. */
  servers: readonly McpServer[]
  leave?: (address: string) => void
}) {
  const signIn = server.signIn!
  const [changing, setChanging] = useState(false)
  const { trouble } = signIn
  /** Another sign-in is a way out of it. */
  const anew = trouble !== null && trouble !== 'server'
  if (signIn.state === 'signed_in')
    return (
      <>
        <SignedInRow
          server={server}
          shared={servers.filter(({ signIn: other }) => other?.group === signIn.group).length > 1}
          onChange={signIn.with === 'google' && !anew ? () => setChanging(!changing) : undefined}
          changing={changing}
        />
        {signIn.with === 'service' && anew && (
          <ServiceSignIn server={server} leave={leave} why={null} />
        )}
        {signIn.with === 'google' && (changing || anew) && (
          <GoogleSignIn
            servers={servers}
            leave={leave}
            {...(!anew && { onClose: () => setChanging(false) })}
          />
        )}
      </>
    )
  const why = signIn.state === 'again' ? AGAIN : null
  return signIn.with === 'google' ? (
    <GoogleSignIn servers={servers} leave={leave} why={why} />
  ) : (
    <ServiceSignIn server={server} leave={leave} why={why} />
  )
}

function SignedInRow({
  server,
  shared,
  changing,
  onChange,
}: {
  server: McpServer
  /** Another connector has the same sign-in. */
  shared: boolean
  changing: boolean
  /** Google only. */
  onChange?: (() => void) | undefined
}) {
  const out = useSignOut()
  const signIn = server.signIn!
  const trouble = troubleLine(server)
  const covers = coversLine(server)
  return (
    <section className="bold-connector-form" data-protected="flex" aria-label="Sign-in">
      <p>
        <b>Signed in</b>
        {signIn.host && <> at {signIn.host}</>}.
        {trouble === null && ' Score renews it by itself as long as the service allows.'}
      </p>
      {trouble && <p role="note">{trouble}</p>}
      {covers && <p role="note">{covers}</p>}
      {shared && (
        <p className="small muted">
          Gmail and Google Calendar share this sign-in, so signing out ends both.
        </p>
      )}
      {out.isError && <p role="alert">{settingProblem(out.error, GONE).text}</p>}
      <div className="row wrap">
        <button
          type="button"
          className="btn"
          disabled={out.isPending}
          onClick={() => out.mutate(server.id)}
        >
          {out.isPending ? 'Signing out…' : 'Sign out'}
        </button>
        {onChange && (
          <button type="button" className="btn ghost" aria-expanded={changing} onClick={onChange}>
            {covers && !changing ? 'Sign in again with less' : 'Change what it may do'}
          </button>
        )}
      </div>
    </section>
  )
}

function ServiceSignIn({
  server,
  leave,
  why,
}: {
  server: McpServer
  leave: (address: string) => void
  why: string | null
}) {
  const signIn = server.signIn!
  const form = useSecretForm(GONE)
  const client = useQueryClient()
  const leads = leadsLine(server)
  const [clientId, setClientId] = useState('')
  const secret = useRef<HTMLInputElement>(null)
  const { origin } = window.location
  const stuck = noReturn(origin, 'service')
  const { typesClient, clientId: kept } = signIn
  const ready =
    !form.busy && form.password !== '' && (!typesClient || clientId !== '' || kept !== null)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    const { host, wider } = signIn
    const body = {
      ...typedClient(clientId, secret.current),
      ...{ password: form.password, shown: { host, wider } },
    }
    void form.send(
      () => startSignIn(server.id, body),
      leave,
      (error) => {
        // It leads somewhere else than this page says: read it again, so that the line is there.
        if (error instanceof ApiError && error.code === 'look_first')
          void client.invalidateQueries({ queryKey: connectorsQuery.queryKey })
      },
    )
    if (secret.current) secret.current.value = ''
  }
  return (
    <form
      className="bold-connector-form"
      data-protected="flex"
      aria-label={`Sign in to ${server.label}`}
      autoComplete="off"
      onSubmit={submit}
    >
      <p>
        {why ??
          (signIn.host
            ? `You sign in on the page of ${signIn.host}. Score never sees your password there.`
            : 'You sign in on the service’s own page. Score never sees your password there.')}
      </p>
      {leads && (
        <p role="note" className="bold-connector-leads">
          {leads}
        </p>
      )}
      {stuck !== null ? (
        <p role="note">{stuck}</p>
      ) : (
        <>
          {typesClient && (
            <>
              <p>
                This service doesn’t register Score by itself. Make a client there, often called an
                OAuth app, give it this return address, and bring its ID back.
              </p>
              <ReturnAddress address={returnAddress(origin)} />
              <ClientFields
                {...{ kept, id: clientId, onId: setClientId, secret, secretNeeded: false }}
              />
            </>
          )}
          <PasswordField {...form.field} />
          <SettingRefusal problem={form.problem} />
          <div className="row wrap">
            <button type="submit" className="btn primary" disabled={!ready}>
              {form.busy ? 'Opening the page…' : 'Sign in'}
            </button>
          </div>
        </>
      )}
    </form>
  )
}
