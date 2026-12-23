import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useModelProviders } from './providers/provider-queries.ts'

/**
 * The first step where there is no Hermes (RT.U1-15): Score's own agents need a model endpoint. Codex agents sign in by
 * themselves, so nobody has to add one.
 */
export function FirstRunModels({ mark }: { mark: (ok: boolean) => ReactNode }) {
  const providers = useModelProviders()
  const count = providers.data?.length ?? 0
  return (
    <li className="bold-first-run-card bold-first-run-hermes">
      {mark(count > 0)}
      <span className="bold-first-run-hermes-copy">
        <h2>Where agents get their models</h2>
        <span className="small muted">
          {providers.isError
            ? 'Couldn’t check your model endpoints.'
            : count > 0
              ? `${count === 1 ? 'One endpoint is' : `${count} endpoints are`} set up: ${providers.data!.map((one) => one.label).join(', ')}.`
              : 'Score’s agents use a model endpoint of yours, such as an API key or a model on this computer. Codex agents use your ChatGPT sign-in instead.'}
        </span>
        <span className="bold-first-run-help small">
          <Link to="/b/settings/connections#api-endpoints">
            {count > 0 ? 'See your endpoints' : 'Add a model endpoint'}
          </Link>
        </span>
      </span>
    </li>
  )
}
