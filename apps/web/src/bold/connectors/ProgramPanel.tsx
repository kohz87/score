import type { ConnectorProgram, McpServer } from '@score/contract'
import { useState, type FormEvent, type ReactNode } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { newerServer } from './connector-queries.ts'
import { NETWORKS, sizeText } from './program-model.ts'
import { approveProgram, fetchProgram } from './program-queries.ts'

const GONE = 'This connector is gone. It was removed somewhere else.'
const CHANGED = 'It changed meanwhile. Look at it again.'

/**
 * What a program is, whole, and a person's yes to exactly that: fetching its code, approving it, and what it wrote. The yes
 * goes with the digest of what is on the page.
 */
export function ProgramPanel({
  server,
  program,
  onChange,
  onApproved,
}: {
  server: McpServer
  program: ConnectorProgram
  /** What the server stored, or has now. */
  onChange: (server: McpServer) => void
  onApproved: () => void
}) {
  const { state } = program
  return (
    <section
      className="card bold-connector-program"
      data-protected="flex"
      aria-labelledby="connector-program-title"
    >
      <h3 id="connector-program-title">
        {state === 'ready' ? 'What it runs' : 'What it would run'}
      </h3>
      <Facts program={program} />
      {state === 'fetch' && <Fetch {...{ server, program, onChange }} />}
      {state === 'approve' && <Approve {...{ server, program, onChange, onApproved }} />}
      {state === 'ready' && (
        <p>
          <b>{program.running ? 'Approved and running.' : 'Approved.'}</b> Score starts it when a
          tool is needed, and ends it after ten minutes without use and with Score itself.
        </p>
      )}
      {program.problem && <p role="alert">{program.problem}</p>}
      {program.said && (
        <details>
          <summary>What it wrote beside its answers</summary>
          <pre className="bold-program-said">{program.said}</pre>
        </details>
      )}
    </section>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}
function Facts({ program }: { program: ConnectorProgram }) {
  const { command, args, env, network, folders, source, fetches, code } = program
  return (
    <dl>
      <Fact name="Command">
        <code>{command}</code>
      </Fact>
      {args.length > 0 && (
        <Fact name={args.length === 1 ? 'Argument' : `Arguments (${args.length})`}>
          <ol>
            {args.map((arg, at) => (
              <li key={at}>
                <code>{arg}</code>
              </li>
            ))}
          </ol>
        </Fact>
      )}
      <Fact name="Code">
        {fetches ? (
          <>
            {fetches.name}, version {fetches.version}, from {fetches.from}
            {code ? `. Fetched: ${sizeText(code)}` : ''}
          </>
        ) : source ? (
          <>
            A copy of <code>{source}</code>
            {code ? `: ${sizeText(code)}` : ''}
          </>
        ) : (
          'Part of this computer’s system'
        )}
      </Fact>
      <Fact name="Network">{NETWORKS[network]}</Fact>
      <Fact name="Your folders">
        {folders.length === 0 ? (
          'None. It sees only an empty folder of its own.'
        ) : (
          <ul>
            {folders.map(({ path, write }) => (
              <li key={path}>
                <code>{path}</code> {write ? '(reads and changes files)' : '(only reads)'}
              </li>
            ))}
          </ul>
        )}
      </Fact>
      {env.length > 0 && (
        <Fact name="Variables">
          <code>{env.join(', ')}</code>
        </Fact>
      )}
    </dl>
  )
}

type StepProps = {
  server: McpServer
  program: ConnectorProgram
  onChange: (server: McpServer) => void
}

function Fetch({ server, program, onChange }: StepProps) {
  const form = useSecretForm(GONE)
  const from = program.fetches?.from ?? 'the internet'
  return (
    <>
      <p>
        <b>Its code isn’t here yet.</b> Score fetches it from {from}, locked away like the program
        itself, and runs nothing of it. Then you approve what came.
      </p>
      <SettingRefusal problem={form.problem} />
      <div className="row wrap">
        <button
          type="button"
          className="btn primary"
          disabled={form.busy}
          onClick={() =>
            void form.send(
              () => fetchProgram(server.id, program.digest),
              onChange,
              (error) => {
                const now = newerServer(error)
                if (now) onChange(now)
                return now && { text: CHANGED }
              },
            )
          }
        >
          {form.busy ? `Fetching from ${from}…` : `Fetch from ${from}`}
        </button>
      </div>
    </>
  )
}

function Approve({
  server,
  program,
  onChange,
  onApproved,
}: StepProps & { onApproved: () => void }) {
  const form = useSecretForm(GONE)
  /** What the person was looking at when they began to type. A page that changed under them starts anew. */
  const [seen, setSeen] = useState(program.digest)
  const other = seen !== program.digest
  function submit(event: FormEvent) {
    event.preventDefault()
    if (form.password === '' || form.busy || other) return
    void form.send(
      () => approveProgram(server.id, seen, form.password),
      (now) => {
        onChange(now)
        onApproved()
      },
      (error) => {
        const now = newerServer(error)
        if (now) onChange(now)
        return now && { text: CHANGED }
      },
    )
  }
  return (
    <form
      className="bold-program-approve"
      data-protected="flex"
      aria-label={`Approve ${server.label}`}
      onSubmit={submit}
    >
      <p>
        <b>It waits for your approval.</b> Your yes is for exactly what stands here. If anything of
        it changes, Score asks you again.
      </p>
      {other ? (
        <p role="note">
          {CHANGED}{' '}
          <button type="button" className="link" onClick={() => setSeen(program.digest)}>
            I looked at it
          </button>
        </p>
      ) : (
        <PasswordField {...form.field} />
      )}
      <SettingRefusal problem={form.problem} />
      <div className="row wrap">
        <button
          type="submit"
          className="btn primary"
          disabled={form.password === '' || form.busy || other}
        >
          {form.busy ? 'Approving…' : 'Approve and start'}
        </button>
      </div>
    </form>
  )
}
