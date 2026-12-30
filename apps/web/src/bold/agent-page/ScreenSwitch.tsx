import type { AgentDetail, AgentProfile } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router'
import { MoreCard } from '../agent-more/MoreCard.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { boldAgentScreenLink, boldSettingsSectionLink } from '../bold-links.ts'
import { ONE_OF_TWO, ScreenKinds, type Kind } from '../coding-screen/ScreenKinds.tsx'
import { settingProblem } from '../setting-problem.ts'
import { sandboxStatusQuery } from './place-queries.ts'
import { useProfilePatch } from './profile-queries.ts'
import '../long-work/long-work.css'
import '../coding-screen/coding-screen.css'

const GONE = 'This agent is gone. It was removed.'

/** "Screen" of a Score agent (RT.R6-9, decision 263). It opens nothing by itself, so it takes no password; off ends things, so it asks. */
export function ScreenSwitch({ agent, profile }: { agent: AgentDetail; profile: AgentProfile }) {
  const client = useQueryClient()
  const status = useQuery(sandboxStatusQuery)
  const save = useProfilePatch(agent.id)
  const whole = useRef<HTMLDivElement>(null)
  const name = agentDisplayName(agent)
  const on: Kind | null = profile.desktop ? 'desktop' : profile.screen ? 'browser' : null
  const desk = status.data?.desk
  // It comes with the profile, after the page went to where its section stood.
  const wanted = useLocation().hash === '#agent-screen'
  useEffect(() => {
    if (wanted) whole.current?.scrollIntoView?.({ block: 'center' })
  }, [wanted])
  const turn = (kind: Kind | null, done: () => void) => {
    const next = kind ?? on
    save.mutate(next === 'desktop' ? { desktop: kind !== null } : { screen: kind !== null }, {
      onSettled: () => {
        done()
        void client.invalidateQueries({ queryKey: ['bot-screen', agent.id] })
      },
    })
  }
  return (
    <div ref={whole} className="bold-cs" data-protected="flex">
      <MoreCard id="agent-screen" title="Screen">
        <ScreenKinds
          {...{ name, on }}
          disabled={false}
          busy={save.isPending}
          problem={save.isError ? settingProblem(save.error, GONE).text : null}
          ends={(kind) =>
            kind === 'browser'
              ? `The browser goes off now, also in the middle of a job. Questions about it are closed, and it asks anew for every site when you turn this on again. What it is signed in to stays until you remove ${name}.`
              : 'The desktop goes off now, also in the middle of a job. What is open on it is gone.'
          }
          onAsk={() => save.reset()}
          onTurn={turn}
          browserNote={
            desk &&
            !desk.ready && (
              <p>
                This computer isn’t ready for it. {desk.reason}{' '}
                <Link className="link" to={boldSettingsSectionLink('computer')}>
                  Open Settings › Computer
                </Link>
              </p>
            )
          }
        />
        <div className="bold-cs-part">
          <p className="small muted">
            {ONE_OF_TWO} It works there without your files and sign-ins. In the browser it asks
            before it opens a site, and once before it clicks or types there.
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
      </MoreCard>
    </div>
  )
}
