import type { AgentSummary, BotScreenStatus, WatchOverviewItem } from '@score/contract'
import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { useStreamQuery } from '../data/query-client.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import { surfaceLabels } from '../routes/watch/watch-model.ts'
import {
  botScreenFrameUrl,
  botScreenQuery,
  lastStepsQuery,
  useWatchOverview,
} from '../routes/watch/watch-queries.ts'
import { agentDisplayName, onTeam } from './bold-agents.ts'
import { boldAgentScreenLink } from './bold-links.ts'
import { deskAt } from './screens/desk-lines.ts'
import { Desk, DeskLine, SmallDesk } from './screens/Desk.tsx'
import { RailIcon } from './shell/RailIcon.tsx'
import './bold-screens.css'

// Screens as the v2 prototype draws it (RT.U1-16): one card per desktop, each a link, then the shared browser and this
// computer. It reads the watch overview, each agent's Bot Desktop status, and the last steps of a card that draws them.

const POLL_MS = 5000

type Card = {
  agent: AgentSummary
  name: string
  bot: BotScreenStatus | undefined
  /** The desktop's state couldn't be read, so nobody knows whether a person is at it. */
  unknown: boolean
  overview: WatchOverviewItem | undefined
}

/** Whether there is a desktop to show: a program runs one, or the agent has once opened a terminal, a file or a page. */
function hasDesktop({ bot, overview }: Card): boolean {
  return (
    bot?.state === 'running' ||
    bot?.state === 'human' ||
    bot?.state === 'sandboxed' ||
    Boolean(overview?.surface || overview?.thumbnail || overview?.live)
  )
}

/** The desktop drawn from the agent's last recorded step. Asked for by the cards that need it alone. */
function LastStep({ agentId }: { agentId: string }) {
  const definition = useMemo(() => lastStepsQuery(agentId), [agentId])
  const frames = useStreamQuery(definition)
  const step = useMemo(() => deskAt(frames.data ?? []), [frames.data])
  if (step) return <SmallDesk step={step} />
  return (
    <DeskLine>
      {frames.data
        ? 'Nothing on screen'
        : frames.status === 'error'
          ? 'Score can’t read its last step.'
          : 'Loading its last step…'}
    </DeskLine>
  )
}

/** What the small desktop shows: the live picture, words while a person holds it, or the last recorded step. */
function CardDesk({ card }: { card: Card }) {
  const { bot } = card
  if (bot?.state === 'running')
    return (
      <img
        className="bold-sc-img"
        src={botScreenFrameUrl(card.agent.id, bot.frameSeq)}
        alt={`${card.name}’s desktop, live`}
        draggable={false}
      />
    )
  if (bot?.state === 'human')
    return <DeskLine>Someone has taken over this desktop. Score hides it while they work.</DeskLine>
  // Until the desktop's state is known, a person may be using it: no picture of any kind yet.
  if (!bot)
    return (
      <DeskLine>
        {card.unknown ? 'Score can’t tell what is on this screen.' : 'Checking the screen…'}
      </DeskLine>
    )
  return <LastStep agentId={card.agent.id} />
}

function ScreenCard({ card }: { card: Card }) {
  const { bot, overview, name } = card
  const held = bot?.state === 'human'
  const live = bot?.state === 'running' || Boolean(overview?.live)
  const chip = held ? 'Someone has control' : live ? 'live' : 'idle'
  const doing = overview?.status || 'Nothing going on'
  return (
    <Link
      className="bold-sc-card"
      to={boldAgentScreenLink(card.agent.id)}
      aria-label={`${name}, ${chip}. Open screen`}
    >
      <Desk small>
        <CardDesk card={card} />
      </Desk>
      <span className="bold-sc-who">
        <AgentGlyph agent={card.agent} size="xs" bare decorative />
        <b className="bold-sc-name">{name}’s desktop</b>
        <span
          className={`bold-sc-chip${held ? ' bold-sc-control' : ''}`}
          data-tone={held ? 'control' : live ? 'live' : 'quiet'}
          data-protected={held ? 'inline-flex' : undefined}
        >
          {chip}
        </span>
      </span>
      <span className="bold-sc-doing">
        {overview?.surface ? `${surfaceLabels[overview.surface]} · ${doing}` : doing}
      </span>
    </Link>
  )
}

function OffFace({ name, line }: { name: string; line: string }) {
  return (
    <>
      <Desk small>
        <DeskLine>{line}</DeskLine>
      </Desk>
      <span className="bold-sc-who">
        <RailIcon view="screens" size={16} />
        <b className="bold-sc-name">{name}</b>
        <span className="bold-sc-chip" data-tone="quiet">
          off
        </span>
      </span>
    </>
  )
}

/** The prototype's two other screens. Both are off for everyone until agents can use them (RT.R6). */
function OtherScreens() {
  return (
    <>
      <div className="bold-sc-card bold-sc-off">
        <OffFace name="Shared browser" line="Off. This comes with a later version." />
        <span className="bold-sc-doing">You and the agents, one browser</span>
      </div>
      <Link
        className="bold-sc-card bold-sc-off"
        to="/b/settings/computer"
        aria-label="This computer, off. Open Settings, Computer"
      >
        <OffFace name="This computer" line="Off. Agents can’t use your own desktop yet." />
        <span className="bold-sc-doing">More in Settings › Computer</span>
      </Link>
    </>
  )
}

/** Agents that never opened anything have no card, as in the prototype; a line names them, each a way to its page. */
function WithoutDesktop({ cards }: { cards: Card[] }) {
  if (cards.length === 0) return null
  return (
    <p className="bold-sc-note">
      No desktop yet:{' '}
      {cards.map((card, index) => (
        <span key={card.agent.id}>
          {index > 0 && ', '}
          <Link to={boldAgentScreenLink(card.agent.id)}>{card.name}</Link>
        </span>
      ))}
      . A card appears here when an agent first opens a terminal, a file or a page.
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
  const loading =
    (agentsState.status === 'pending' && !agentsState.data) || (!known && !overview.isError)
  const failed = agentsState.status === 'error' && !agentsState.data

  return (
    <div className="bold-page bold-sc" data-ui-page="screens">
      <header className="bold-sc-head">
        <h1>Screens</h1>
        <p className="bold-lede">
          Every agent works on its own desktop. Watch live, scrub back through what happened, or
          take over.
        </p>
      </header>
      {overview.isError && (
        <p className="bold-sc-note" role="status">
          Score can’t read what the agents are doing right now.
        </p>
      )}
      {failed ? (
        <p className="bold-sc-note" role="alert">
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
            <OtherScreens />
          </div>
          <WithoutDesktop cards={cards.filter((card) => !shown.includes(card))} />
        </>
      )}
    </div>
  )
}
