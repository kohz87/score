import { useQuery } from '@tanstack/react-query'
import { ComputerScreens } from './shared-browser/ComputerScreens.tsx'
import { sandboxStatusQuery } from './agent-page/place-queries.ts'

/** Settings › Computer (prototype setup.js): whether Score's own agents can run commands here, and in what. */
export function BoldComputer() {
  const status = useQuery(sandboxStatusQuery)
  const rows = status.data && [
    {
      name: 'Docker',
      what: 'A new container for each command, from the image Score was set up with.',
      ...status.data.docker,
      note: null,
      todo: 'Until then, agents set to Docker run no commands. Install or start Docker, then check again.',
    },
    {
      name: 'Sandbox on this computer',
      what: 'A new sandbox for each command, without your home folder.',
      ...status.data.local,
      todo: 'Until then, no agent can be set to This computer. Fix what it says, then check again.',
    },
  ]
  return (
    <div className="bold-computer" id="computer">
      <h2 id="settings-computer">Computer</h2>
      <section className="card" aria-labelledby="computer-commands">
        <h3 id="computer-commands">Commands of Score’s own agents</h3>
        <p className="muted">
          Score agents never run a command outside a sandbox. Which one, its network and its folder
          are set on each agent’s page, under Safety.
        </p>
        {status.isPending && <p role="status">Checking what is ready…</p>}
        {status.isError && (
          <p role="alert">Couldn’t check. Make sure the Score server is running.</p>
        )}
        {rows && (
          <ul className="bold-computer-rows">
            {rows.map(({ name, what, ready, reason, note, todo }) => (
              <li key={name}>
                <span>
                  <b>{name}</b>
                  <span className="small muted">{what}</span>
                  {!ready && (
                    <span className="small">
                      {reason ?? 'Score can’t say why.'} {todo}
                    </span>
                  )}
                  {ready && note && <span className="small">{note}</span>}
                </span>
                <span className="bold-state-chip" data-tone={ready ? 'ok' : 'warn'}>
                  {ready ? 'Ready' : 'Not ready'}
                </span>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className="btn sm bold-computer-again"
          disabled={status.isFetching}
          onClick={() => void status.refetch()}
        >
          {status.isFetching ? 'Checking…' : 'Check again'}
        </button>
        <p className="small muted">
          Only the Score server talks to Docker. Whoever can use Docker here can change anything on
          this computer, so no agent is given that access.
        </p>
      </section>
      <ComputerScreens desk={status.data?.desk} desktop={status.data?.desktop} />
    </div>
  )
}
