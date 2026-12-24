import { isPersonalRuntime } from '@score/contract'
import { Link } from 'react-router'
import { ModelPicker as HermesModelPicker } from '../components/ModelPicker.tsx'
import { ModelPicker } from './agent-page/ModelPicker.tsx'
import { SCORE_ENGINE } from './bold-add-agent-types.ts'
import { DIRECT_ONLY, isDirectOnly } from './direct-only.ts'
import { CodexSignIn } from './providers/CodexSignIn.tsx'
import { CHECKING } from './providers/sign-in-model.ts'
import { PERSONAL_WORDS } from './providers/personal-programs.ts'
import type { AddAgent, ProgramDraft } from './use-add-agent.ts'

/** Under the engine: only what it can't do without. */
export function EngineNeeds({ form }: { form: AddAgent }) {
  if (form.program) return <ProgramNeeds draft={form.program} />
  switch (form.engine) {
    case 'score':
      return <ScoreNeeds score={form.score} />
    default: {
      const { chosen, setChosen } = form.hermes
      return (
        <HermesModelPicker
          label="Model"
          required
          value={{ model: chosen.model, provider: chosen.provider ?? null }}
          onChange={({ model, provider }) =>
            setChosen(({ cloneFrom }) => ({
              model,
              ...(provider && { provider }),
              ...(cloneFrom && { cloneFrom }),
            }))
          }
        />
      )
    }
  }
}

function ScoreNeeds({ score }: { score: AddAgent['score'] }) {
  const { providers, model, setModel, problem } = score
  if (providers.isPending) return <p role="status">Loading endpoints…</p>
  if (providers.isError)
    return <p role="alert">Couldn’t load the endpoints. Check that the Score server is running.</p>
  if (providers.data.length === 0)
    return (
      <p>
        It needs an API endpoint for its model first.{' '}
        <Link className="link" to="/b/settings/connections">
          Open Settings, Connections
        </Link>
      </p>
    )
  return (
    <>
      <ModelPicker providers={providers.data} value={model} onChange={setModel} />
      {problem?.field === 'model' && <p role="alert">{problem.text}</p>}
      <p className="small muted">
        {isDirectOnly(SCORE_ENGINE) && `${DIRECT_ONLY}: it can’t join rooms, teams or jobs. `}
        Its API key pays for each turn.
      </p>
    </>
  )
}

/**
 * One line with the state of the program. Signing in to Codex stands in its place while it is needed; to the others
 * the person signs in with the program itself.
 */
function ProgramNeeds({ draft: { runtime, program } }: { draft: ProgramDraft }) {
  const { info, installed, problem, signedIn, state, programs } = program
  const words = isPersonalRuntime(runtime) ? PERSONAL_WORDS[runtime] : null
  const ready = installed && signedIn && problem === null
  const missing = !programs.isPending && !installed
  const signsInItself = words !== null && installed && !signedIn && state !== CHECKING
  return (
    <>
      <div className="small coding-add-context" data-protected="block">
        <p role="status" data-key-tone={state.tone === 'warn' ? 'warn' : undefined}>
          {ready ? (words?.plan ?? 'Ready · uses your ChatGPT plan') : (problem ?? state.text)}
        </p>
        {missing && info?.message && <p>{info.message}</p>}
        {missing && info?.state === 'not_installed' && words && <p>{words.get}</p>}
        {signsInItself && <p>{words.signIn}</p>}
        {info?.warning && <p role="note">{info.warning}</p>}
        {(missing || problem !== null || signsInItself) && (
          <button
            type="button"
            className="link"
            disabled={program.checking}
            onClick={program.checkAgain}
          >
            {program.checking ? 'Checking…' : 'Check again'}
          </button>
        )}
      </div>
      {words === null && installed && !signedIn && <CodexSignIn />}
    </>
  )
}
