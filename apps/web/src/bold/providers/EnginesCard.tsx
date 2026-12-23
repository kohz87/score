import { useSystemStatus } from '../../routes/settings/settings-queries.ts'
import { CodexSignIn } from './CodexSignIn.tsx'
import { useModelProviders } from './provider-queries.ts'
import { scoreEngineState, type EngineState } from './providers-model.ts'
import { CHECKING } from './sign-in-model.ts'
import { useCodexState } from './sign-in-queries.ts'

/** Settings › Connections, "Engines" (prototype setup.js): what runs the agents, and how each signs in. */
export function EnginesCard() {
  const providers = useModelProviders()
  const system = useSystemStatus()
  const codex = useCodexState()
  const hermes: EngineState = system.data?.hermes.reachable
    ? { text: 'Connected', tone: 'ok' }
    : { text: system.isError ? 'Couldn’t check' : 'Not reachable', tone: 'warn' }
  const rows: { name: string; how: string; note?: string; state: EngineState }[] = [
    {
      name: 'Score runtime',
      how: 'API keys below',
      state: providers.isPending ? CHECKING : scoreEngineState(providers.data),
    },
    ...(codex.info
      ? [
          {
            name: codex.info.label,
            how: `Sign in with ChatGPT, inside ${codex.info.label}`,
            ...(codex.problem !== null && { note: codex.problem }),
            state: codex.state,
          },
        ]
      : []),
    ...(system.data?.hermes.neverSeen
      ? []
      : [
          {
            name: 'Hermes',
            how: 'Current engine, while the move happens',
            state: system.isPending ? CHECKING : hermes,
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
                {note && (
                  <div className="small" data-key-tone="warn">
                    {note}
                  </div>
                )}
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
      {codex.installed && <CodexSignIn />}
      {codex.programs.isError && <p role="alert">Couldn’t check the coding programs.</p>}
      <p className="small muted">
        Your ChatGPT plan is used only through Codex. Score never reads its login.
      </p>
    </section>
  )
}
