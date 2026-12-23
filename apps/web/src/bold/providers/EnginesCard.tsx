import { EngineSchema, signsInHere } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useSystemStatus } from '../../routes/settings/settings-queries.ts'
import { codingRuntimesQuery } from '../../routes/team/coding-agent-queries.ts'
import { CodexSignIn } from './CodexSignIn.tsx'
import { useModelProviders } from './provider-queries.ts'
import { scoreEngineState, type EngineState } from './providers-model.ts'
import { isInstalled, signInState } from './sign-in-model.ts'
import { useCodexSignIn } from './sign-in-queries.ts'

/** Settings › Connections, "Engines" (prototype setup.js): what runs the agents, and how each signs in. */
export function EnginesCard() {
  const providers = useModelProviders()
  const programs = useQuery(codingRuntimesQuery)
  const system = useSystemStatus()
  const codex = programs.data?.find((info) => signsInHere(info.runtime))
  const { query: signIn } = useCodexSignIn(isInstalled(codex))
  const checking: EngineState = { text: 'Checking…', tone: 'ok' }
  const hermes: EngineState = system.data?.hermes.reachable
    ? { text: 'Connected', tone: 'ok' }
    : { text: system.isError ? 'Couldn’t check' : 'Not reachable', tone: 'warn' }
  const rows: { name: string; how: string; note?: string; state: EngineState }[] = [
    {
      name: 'Score runtime',
      how: 'API keys below',
      state: providers.isPending ? checking : scoreEngineState(providers.data),
    },
    // Programs that are an engine, not every program the server knows.
    ...(programs.data ?? [])
      .filter((info) => EngineSchema.safeParse(info.runtime).success)
      .map((info) => ({
        name: info.label,
        how: `Sign in with ChatGPT, inside ${info.label}`,
        ...(info.state === 'untested_version' && info.version
          ? { note: `Version ${info.version}, not tested with this Score` }
          : {}),
        state: signInState(info, signIn.data, signIn.isPending),
      })),
    ...(system.data?.hermes.neverSeen
      ? []
      : [
          {
            name: 'Hermes',
            how: 'Current engine, while the move happens',
            state: system.isPending ? checking : hermes,
          },
        ]),
  ]
  return (
    <section className="card" aria-labelledby="bold-engines-title">
      <h3 id="bold-engines-title">Engines</h3>
      <table className="bold-engines">
        <thead>
          <tr>
            <th scope="col">Engine</th>
            <th scope="col">How it signs in</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, how, note, state }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td className="muted">
                {how}
                {note && <div className="small">{note}</div>}
              </td>
              <td>
                <span className="bold-state-chip" data-tone={state.tone}>
                  {state.text}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {isInstalled(codex) && <CodexSignIn />}
      {programs.isError && <p role="alert">Couldn’t check the coding programs.</p>}
      <p className="small muted">
        Your ChatGPT plan is used only through Codex. Score never reads its login.
      </p>
    </section>
  )
}
