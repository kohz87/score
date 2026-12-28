import { isPhone, type AgentDetail } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useMediaQuery } from '../../data/use-media.ts'
import { codingAgentsQuery, useCodingPatch } from '../../routes/team/coding-agent-queries.ts'
import { Fail, MoreCard, problem } from '../agent-more/MoreCard.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { boldAgentScreenLink } from '../bold-links.ts'
import { Chevron } from '../goal/goal-parts.tsx'
import { AppCommandsWindow } from '../long-work/GoalCommands.tsx'
import { useGoalCommands } from '../long-work/goal-commands-queries.ts'
import { GONE } from '../long-work/long-work-model.ts'
import { ReadWindow } from '../long-work/ReadWindow.tsx'
import { appWords, beforeWords } from './app-model.ts'
import { workAppsQuery } from './app-queries.ts'
import { AppWindow } from './AppWindow.tsx'
import '../long-work/long-work.css'
import './coding-screen.css'

/** "Screen" of a coding agent (decision 249): one switch, for a browser that only shows the app it works on. */
export function CodingScreenCard({ agent }: { agent: AgentDetail }) {
  const client = useQueryClient()
  const coding = useQuery(codingAgentsQuery).data?.find(({ id }) => id === agent.id)
  const on = coding?.browser ?? false
  const [open, setOpen] = useState<'off' | 'app' | 'before' | null>(null)
  const [said, setSaid] = useState('')
  const small = useMediaQuery('(max-width: 860px)')
  const phone = small || isPhone(navigator.userAgent)
  const name = agentDisplayName(agent)
  const apps = useQuery({ ...workAppsQuery(agent.id), enabled: on })
  const save = useCodingPatch(
    agent,
    () => {
      void client.invalidateQueries({ queryKey: ['coding'] })
      void client.invalidateQueries({ queryKey: ['bot-screen', agent.id] })
    },
    () => setOpen(null),
  )
  const whole = useRef<HTMLDivElement>(null)
  // It comes with the agent's settings, after the page went to where its section stood.
  const wanted = useLocation().hash === '#agent-screen' && coding !== undefined
  useEffect(() => {
    if (wanted) whole.current?.scrollIntoView?.({ block: 'center' })
  }, [wanted])
  const turn = (browser: boolean) =>
    save.mutate(
      { browser },
      { onSuccess: () => setSaid(browser ? 'The browser is on' : 'The browser is off') },
    )
  const app = apps.data && appWords(apps.data)
  const before = useGoalCommands(agent.id, on && !phone).read.data
  return (
    <div ref={whole} className="bold-cs" data-protected="flex">
      <MoreCard id="agent-screen" title="Screen">
        <div className="bold-cs-part">
          {phone ? (
            <p className="bold-cs-phone">
              <b>Browser</b> <span>{coding ? (on ? 'On' : 'Off') : ''}</span>
            </p>
          ) : (
            <label className="bold-lw-row">
              <b>Browser</b>
              <input
                type="checkbox"
                role="switch"
                className="bold-lw-switch"
                checked={on}
                disabled={!coding || save.isPending}
                onChange={() => {
                  save.reset()
                  if (on) setOpen('off')
                  else turn(true)
                }}
              />
            </label>
          )}
          <p>A locked browser of its own, for web apps.</p>
        </div>
        {on && !phone && (
          <button
            type="button"
            className="bold-lw-row"
            aria-haspopup="dialog"
            disabled={!apps.data}
            onClick={() => setOpen('app')}
          >
            <span>The app</span>{' '}
            <span className="bold-lw-value" data-warn={(app && !app.isSet) || undefined}>
              {app?.short ?? ''}
            </span>
            <Chevron />
          </button>
        )}
        {on && !phone && app?.isSet && (
          <button
            type="button"
            className="bold-lw-row"
            aria-haspopup="dialog"
            onClick={() => setOpen('before')}
          >
            <span>Before it starts</span>{' '}
            <span className="bold-lw-value">{before && beforeWords(before)}</span>
            <Chevron />
          </button>
        )}
        <div className="bold-cs-part">
          {on && apps.isError && (
            <Fail>{problem(apps.error, 'Couldn’t read how the app starts.')}</Fail>
          )}
          {on && apps.data?.unready && <p className="small">{apps.data.unready}</p>}
          <p className="small muted">
            Without your files and sign-ins. In long work it sees only the work’s own copy of the
            app.
            {phone && ' You can change this on a computer.'}
          </p>
          {on && (
            <Link className="link" to={boldAgentScreenLink(agent.id)}>
              Open {name}’s screen
            </Link>
          )}
        </div>
        <p role="status" className="bold-sr-only">
          {said}
        </p>
        {save.isError && open === null && <Fail>{problem(save.error, GONE)}</Fail>}
        {open === 'off' && (
          <ReadWindow title={`Turn off ${name}’s browser?`} onClose={() => setOpen(null)}>
            <p>It goes off now, also in the middle of a round. {name} goes on without looking.</p>
            {save.isError && <p role="alert">{problem(save.error, GONE)}</p>}
            <div className="bold-lw-acts">
              <button type="button" className="btn ghost" onClick={() => setOpen(null)}>
                Keep it on
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={save.isPending}
                onClick={() => turn(false)}
              >
                {save.isPending ? 'Turning off…' : 'Turn off'}
              </button>
            </div>
          </ReadWindow>
        )}
        {open === 'app' && apps.data && (
          <AppWindow agentId={agent.id} name={name} now={apps.data} onClose={() => setOpen(null)} />
        )}
        {open === 'before' && (
          <AppCommandsWindow agentId={agent.id} onClose={() => setOpen(null)} />
        )}
      </MoreCard>
    </div>
  )
}
