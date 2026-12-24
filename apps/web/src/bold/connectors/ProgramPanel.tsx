import type { ConnectorProgram, McpServer } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { connectorsQuery, newerServer } from './connector-queries.ts'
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
  // Nothing else is known of it.
  if (state === 'broken')
    return (
      <section
        className="card bold-connector-program"
        data-protected="flex"
        aria-labelledby="connector-program-title"
      >
        <h3 id="connector-program-title">What it runs</h3>
        <p role="alert">{program.problem}</p>
      </section>
    )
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
        <details key={state} open={state === 'fetch'}>
          <summary>
            {state === 'fetch'
              ? 'What was said while it was fetched'
              : 'What it wrote beside its answers'}
          </summary>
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
          'None'
        ) : (
          <>
            <ul>
              {folders.map(({ path, write }) => (
                <li key={path}>
                  <code>{path}</code> {write ? '(reads and changes files)' : '(only reads)'}
                </li>
              ))}
            </ul>
            <p className="small">
              The program can also load code from these folders. Score doesn’t check what is in
              them, so whoever changes files there, an agent too, can change what it does.
            </p>
          </>
        )}
      </Fact>
      <Fact name="It also sees">
        A folder of its own, where it keeps things, and this computer’s programs and settings (
        <code>/usr</code> and <code>/etc</code>), which it can only read.
        {network === 'internet' &&
          ' It can send what it reads there to the internet, such as the names of this computer and its users.'}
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
  const client = useQueryClient()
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
                // What npm or uv said is on the connector alone, so it is read again.
                else void client.invalidateQueries({ queryKey: connectorsQuery.queryKey })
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
  const [keep, setKeep] = useState(false)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (form.password === '' || form.busy || other) return
    void form.send(
      () => approveProgram(server.id, seen, form.password, program.stored && keep),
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
        it changes, or an update of this computer replaces the program that runs it, Score asks you
        again.
      </p>
      {program.stored && (
        <div className="bold-connector-ticks">
          <label className="check">
            <input
              type="checkbox"
              checked={keep}
              aria-labelledby="program-keep"
              aria-describedby="program-keep-means"
              onChange={(event) => setKeep(event.target.checked)}
            />
            <span>
              <span id="program-keep">Keep what it stored</span>
              <span className="small muted" id="program-keep-means">
                The new version can then read and run what the one before left in its folder.
                Otherwise that is deleted.
              </span>
            </span>
          </label>
        </div>
      )}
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
