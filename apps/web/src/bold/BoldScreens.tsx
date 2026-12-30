import { useQueries, useQuery } from '@tanstack/react-query'
import { Fragment, useMemo, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useStreamQuery } from '../data/query-client.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import { botScreenQuery, SHARED_BROWSER, useWatchOverview } from '../routes/watch/watch-queries.ts'
import { agentDisplayName, onTeam } from './bold-agents.ts'
import { agentScreenSwitchLink, boldAgentScreenLink } from './bold-links.ts'
import {
  hasDesktop,
  isSwitchedOff,
  ScreenCard,
  SharedBrowserCard,
  ThisComputerCard,
  type Card,
} from './screens/ScreenCards.tsx'
import { sharedBrowserQuery } from './shared-browser/shared-browser-queries.ts'
import './bold-screens.css'

// Screens as the v2 prototype draws it (RT.U1-16, RT.R6-9): one card per desktop, each a link, then the shared browser and
// this computer. It reads the watch overview, each screen's status, and the last steps of a card that draws them.

const POLL_MS = 5000

/** Agents without a card, named in one line, each a way to where something can be done about it. */
function Without({
  cards,
  before,
  to,
  after,
}: {
  cards: Card[]
  before: string
  to: (agentId: string) => string
  after: ReactNode
}) {
  if (cards.length === 0) return null
  return (
    <p className="bold-sc-note">
      {before}{' '}
      {cards.map((card, index) => (
        <Fragment key={card.agent.id}>
          {index > 0 && ', '}
          <Link to={to(card.agent.id)}>{card.name}</Link>
        </Fragment>
      ))}
      {after}
    </p>
  )
}

export function BoldScreensPage() {
  const agentsState = useStreamQuery(agentsQuery)
  const overview = useWatchOverview()
  const agents = useMemo(() => (agentsState.data ?? []).filter(onTeam), [agentsState.data])
  // One Bot Desktop status per agent, polled slowly (several agents) and only while the page is visible.
  const bots = useQueries({
    queries: agents.map((agent) => ({
      ...botScreenQuery(agent.id),
      refetchInterval: POLL_MS,
      refetchIntervalInBackground: false,
    })),
  })
  const settings = useQuery(sharedBrowserQuery)
  const shared = useQuery({
    ...botScreenQuery(SHARED_BROWSER),
    enabled: Boolean(settings.data?.on),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
  })
  const cards: Card[] = agents.map((agent, index) => ({
    agent,
    name: agentDisplayName(agent),
    bot: bots[index]?.data,
    unknown: Boolean(bots[index]?.isError),
    overview: overview.items?.find((entry) => entry.agent.id === agent.id),
  }))
  // Without the overview nobody knows who has a desktop: every agent keeps its card rather than being called empty.
  const known = overview.items !== undefined
  const shown = cards.filter((card) => overview.isError || (known && hasDesktop(card)))
  const rest = cards.filter((card) => !shown.includes(card))
  const loading =
    (agentsState.status === 'pending' && !agentsState.data) || (!known && !overview.isError)
  const failed = agentsState.status === 'error' && !agentsState.data

  return (
    <div className="bold-page bold-sc" data-ui-page="screens">
      <header className="bold-sc-head">
        <h1>Screens</h1>
        <p className="bold-lede">
          Every agent works on its own screen, in a browser or on a desktop. Watch live, scrub back
          through what happened, or take over. The shared browser is one browser you and the agents
          both use.
        </p>
      </header>
      {overview.isError && (
        <p className="bold-sc-note" role="status">
          Score can’t read what the agents are doing right now.
        </p>
      )}
      {failed ? (
        <p className="page-empty" role="alert">
          Score can’t load the agents. Try again in a moment.
        </p>
      ) : loading ? (
        <p className="bold-sc-note" role="status">
          Loading…
        </p>
      ) : (
        <>
          {cards.length === 0 && (
            <p className="bold-sc-none-yet">
              <span>No agents yet.</span>{' '}
              <Link className="link" to="/b/agents?add=agent">
                Add your first agent
              </Link>
              , and what it works on shows here.
            </p>
          )}
          <div className="bold-sc-grid">
            {shown.map((card) => (
              <ScreenCard key={card.agent.id} card={card} />
            ))}
            <SharedBrowserCard settings={settings} status={shared} />
            <ThisComputerCard />
          </div>
          <Without
            cards={rest.filter((card) => !isSwitchedOff(card))}
            before="No desktop yet:"
            to={boldAgentScreenLink}
            after=". A card appears here when an agent first opens a terminal, a file or a page."
          />
          <Without
            cards={rest.filter(isSwitchedOff)}
            before="No screen:"
            to={agentScreenSwitchLink}
            after=". Turn on “Browser” or “Desktop” on an agent’s page, and its screen shows here."
          />
        </>
      )}
    </div>
  )
}
