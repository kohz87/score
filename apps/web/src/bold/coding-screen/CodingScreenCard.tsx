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
import { appWords, beforeWords } from './app-model.ts'
import { workAppsQuery } from './app-queries.ts'
import { AppWindow } from './AppWindow.tsx'
import { ONE_OF_TWO, ScreenKinds, type Kind } from './ScreenKinds.tsx'
import '../long-work/long-work.css'
import './coding-screen.css'

/** "Screen" of a coding agent (decisions 249 and 263): a browser or a Linux desktop, and the app it looks at there. */
export function CodingScreenCard({ agent }: { agent: AgentDetail }) {
  const client = useQueryClient()
  const coding = useQuery(codingAgentsQuery).data?.find(({ id }) => id === agent.id)
  const on: Kind | null = coding?.desktop ? 'desktop' : coding?.browser ? 'browser' : null
  const [open, setOpen] = useState<'app' | 'before' | null>(null)
  const [said, setSaid] = useState('')
  const small = useMediaQuery('(max-width: 860px)')
  const phone = small || isPhone(navigator.userAgent)
  const name = agentDisplayName(agent)
  const apps = useQuery({ ...workAppsQuery(agent.id), enabled: on !== null })
  const save = useCodingPatch(
    agent,
    () => {
      void client.invalidateQueries({ queryKey: ['coding'] })
      void client.invalidateQueries({ queryKey: ['bot-screen', agent.id] })
    },
    () => undefined,
  )
  const whole = useRef<HTMLDivElement>(null)
  // It comes with the agent's settings, after the page went to where its section stood.
  const wanted = useLocation().hash === '#agent-screen' && coding !== undefined
  useEffect(() => {
    if (wanted) whole.current?.scrollIntoView?.({ block: 'center' })
  }, [wanted])
  const turn = (kind: Kind | null, done: () => void) =>
    save.mutate(kind ? { [kind]: true } : { [on ?? 'browser']: false }, {
      onSuccess: () => {
        setSaid(kind ? `The ${kind} is on` : `The ${on ?? 'browser'} is off`)
        done()
      },
    })
  const app = apps.data && appWords(apps.data)
  const before = useGoalCommands(agent.id, on !== null && !phone).read.data
  return (
    <div ref={whole} className="bold-cs" data-protected="flex">
      <MoreCard id="agent-screen" title="Screen">
        <ScreenKinds
          {...{ name, on, phone }}
          disabled={!coding}
          busy={save.isPending}
          problem={save.isError ? problem(save.error, GONE) : null}
          ends={(kind) =>
            `The ${kind} goes off now, also in the middle of a round. ${name} goes on without looking.`
          }
          onAsk={() => save.reset()}
          onTurn={turn}
        />
        {!phone && (
          <button
            type="button"
            className="bold-lw-row"
            aria-haspopup="dialog"
            disabled={!on || !apps.data}
            onClick={() => setOpen('app')}
          >
            <span>The app</span>{' '}
            <span className="bold-lw-value" data-warn={(app && !app.isSet) || undefined}>
              {(on && app?.short) ?? ''}
            </span>
            <Chevron />
          </button>
        )}
        {!phone && (
          <button
            type="button"
            className="bold-lw-row"
            aria-haspopup="dialog"
            disabled={!on || !app?.isSet}
            onClick={() => setOpen('before')}
          >
            <span>Before it starts</span>{' '}
            <span className="bold-lw-value">
              {on && app?.isSet && before ? beforeWords(before) : ''}
            </span>
            <Chevron />
          </button>
        )}
        <div className="bold-cs-part">
          {on && apps.isError && (
            <Fail>{problem(apps.error, 'Couldn’t read how the app starts.')}</Fail>
          )}
          {on && apps.data?.unready && <p className="small">{apps.data.unready}</p>}
          <p className="small muted">
            {ONE_OF_TWO} Without your files and sign-ins. In long work it sees only the work’s own
            copy of the app.
            {phone && ' You can change this on a computer.'}
          </p>
          {/* Its place is kept while nothing is on. */}
          <Link
            className="link"
            data-off={on === null || undefined}
            to={boldAgentScreenLink(agent.id)}
          >
            Open {name}’s screen
          </Link>
        </div>
        <p role="status" className="bold-sr-only">
          {said}
        </p>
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
