import type { CodingRuntimeInfo, SwitchedCodingRuntime } from '@score/contract'
import type { ReactNode } from 'react'
import { useSystemStatus } from '../../routes/settings/settings-queries.ts'
import { CodexSignIn } from './CodexSignIn.tsx'
import { CodingSwitchPanel } from './CodingSwitchPanel.tsx'
import { useModelProviders } from './provider-queries.ts'
import { scoreEngineState, type EngineState } from './providers-model.ts'
import { CHECKING } from './sign-in-model.ts'
import { useCodexState, useCodingSwitches, useSwitchedState } from './sign-in-queries.ts'
import { SWITCH_WORDS } from './switch-model.ts'

/** Settings › Connections, "Engines" (prototype setup.js): what runs the agents, and how each signs in. */
export function EnginesCard() {
  const providers = useModelProviders()
  const system = useSystemStatus()
  const codex = useCodexState()
  const { query } = useCodingSwitches()
  const switches = query.data ?? []
  const hermes: EngineState = system.data?.hermes.reachable
    ? { text: 'Connected', tone: 'ok' }
    : { text: system.isError ? 'Couldn’t check' : 'Not reachable', tone: 'warn' }
  const hermesShown = !system.data?.hermes.neverSeen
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
          <EngineRow
            name="Score runtime"
            how="API keys below"
            state={providers.isPending ? CHECKING : scoreEngineState(providers.data)}
          />
          {codex.info && (
            <EngineRow
              name={codex.info.label}
              how={`Sign in with ChatGPT, inside ${codex.info.label}`}
              note={codex.problem}
              state={codex.state}
            />
          )}
          {switches.map(({ runtime, on }) => on && <SwitchedRow key={runtime} runtime={runtime} />)}
          {hermesShown && (
            <EngineRow
              name="Hermes"
              how="Current engine, while the move happens"
              state={system.isPending ? CHECKING : hermes}
            />
          )}
        </tbody>
      </table>
      {codex.installed && <CodexSignIn />}
      {codex.programs.isError && <p role="alert">Couldn’t check the coding programs.</p>}
      <p className="small muted">
        Your ChatGPT plan is used only through Codex. Score never reads its login.
      </p>
      {switches.map((one) => (
        <CodingSwitchPanel key={one.runtime} program={one} />
      ))}
      {query.isError && <p role="alert">Couldn’t load the switches of other programs.</p>}
    </section>
  )
}

function EngineRow({
  name,
  how,
  note = null,
  state,
}: {
  name: string
  how: string
  note?: ReactNode
  state: EngineState
}) {
  return (
    <tr>
      <th scope="row">{name}</th>
      <td className="muted">
        {how}
        {note !== null && (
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
  )
}

/** Why it isn't there, and where it comes from. */
const notThere = (info: CodingRuntimeInfo | undefined, get: string) =>
  info?.state === 'not_installed' ? [info.message, get].filter(Boolean).join(' ') : info?.message

/** Score never signs in to it: it says how the person does. */
function SwitchedRow({ runtime }: { runtime: SwitchedCodingRuntime }) {
  const { info, installed, problem, signedIn, state, checking, checkAgain } =
    useSwitchedState(runtime)
  const { label, how, get, signIn } = SWITCH_WORDS[runtime]
  const note =
    problem ??
    (state === CHECKING ? null : installed ? (signedIn ? null : signIn) : notThere(info, get))
  return (
    <EngineRow
      name={label}
      how={how}
      note={
        note ? (
          <>
            {note}{' '}
            <button type="button" className="link" disabled={checking} onClick={checkAgain}>
              {checking ? 'Checking…' : 'Check again'}
            </button>
          </>
        ) : null
      }
      state={state}
    />
  )
}
