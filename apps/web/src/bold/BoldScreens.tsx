import type { AgentSummary, BotScreenStatus, WatchOverviewItem } from '@score/contract'
import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { useStreamQuery } from '../data/query-client.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import {
  botScreenFrameUrl,
  botScreenQuery,
  useWatchOverview,
} from '../routes/watch/watch-queries.ts'
import { agentDisplayName, onTeam } from './bold-agents.ts'
import { boldAgentScreenLink } from './bold-links.ts'
import './bold-screens.css'

// 3.18.0, laid out as the v2 prototype's Screens (RT.U1-10): four cards across, each one a link. Web only: it reads the
// watch overview and each agent's Bot Desktop status.

const POLL_MS = 5000

type Card = {
  agent: AgentSummary
  name: string
  doing: string
  bot: BotScreenStatus | undefined
  overview: WatchOverviewItem | undefined
}

type Badge = { text: string; tone: 'live' | 'control' | 'quiet'; dot: boolean }

function badgeOf(card: Card): Badge {
  if (card.bot?.state === 'running') return { text: 'Live', tone: 'live', dot: true }
  if (card.bot?.state === 'human')
    return { text: 'Someone has control', tone: 'control', dot: false }
  if (card.overview?.live) return { text: 'Working', tone: 'quiet', dot: false }
  return { text: 'Idle', tone: 'quiet', dot: false }
}

function Surface({ surface }: { surface: 'terminal' | 'editor' | 'browser' }) {
  if (surface === 'terminal')
    return (
      <span className="bold-sc-code bold-sc-term" aria-hidden="true">
        <span>$ pnpm test</span>
        <span className="bold-sc-dim">ok tests pass</span>
      </span>
    )
  if (surface === 'editor')
    return (
      <span className="bold-sc-code" aria-hidden="true">
        <span className="bold-sc-dim">editing a file</span>
        <span className="bold-sc-del">- old line</span>
        <span className="bold-sc-add">+ new line</span>
      </span>
    )
  return (
    <span className="bold-sc-win" aria-hidden="true">
      <span className="bold-sc-bar" />
      <span className="bold-sc-page">
        <span />
        <span />
      </span>
    </span>
  )
}

/** The miniature's picture, in the brief's order: live frame, hidden while held, screenshot, drawing, nothing. */
function Picture({ card }: { card: Card }) {
  const { bot, overview } = card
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
    return (
      <span className="bold-sc-hidden">
        Someone has taken over this desktop. Score hides it while they work.
      </span>
    )
  // Until the desktop's state is known, a person may be using it: no picture of any kind yet.
  if (!bot) return <span className="bold-sc-none">Checking the screen…</span>
  if (overview?.thumbnail)
    return <img className="bold-sc-img" src={overview.thumbnail} alt="" draggable={false} />
  if (overview?.surface) return <Surface surface={overview.surface} />
  return <span className="bold-sc-none">Nothing on screen</span>
}

const SURFACES = { terminal: 'Terminal', editor: 'Editor', browser: 'Browser' }

/** One agent's screen: the whole card opens it. Taking over is asked for there, beside the live picture. */
function ScreenCard({ card }: { card: Card }) {
  const badge = badgeOf(card)
  const surface = card.overview?.live && card.overview.surface
  return (
    <Link
      className="card bold-sc-card"
      to={boldAgentScreenLink(card.agent.id)}
      aria-label={`${card.name}, ${badge.text}. Open screen`}
    >
      <span className="bold-sc-mini" data-state={card.bot?.state ?? 'unknown'}>
        <Picture card={card} />
      </span>
      <span className="bold-sc-who">
        <AgentGlyph agent={card.agent} size="xs" bare decorative />
        <span className="bold-sc-name">{card.name}’s screen</span>
        <span
          className={`bold-sc-badge${badge.tone === 'control' ? ' bold-sc-control' : ''}`}
          data-tone={badge.tone}
          data-protected={badge.tone === 'control' ? 'inline-flex' : undefined}
        >
          {badge.dot && <span className="bold-sc-dot" aria-hidden="true" />}
          {badge.text}
        </span>
      </span>
      <span className="bold-sc-doing">
        {surface ? `${SURFACES[surface]} · ${card.doing}` : card.doing}
      </span>
    </Link>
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
  const cards: Card[] = agents.map((agent, index) => {
    const item = overview.items?.find((entry) => entry.agent.id === agent.id)
    return {
      agent,
      name: agentDisplayName(agent),
      doing: item?.status || 'Nothing going on',
      bot: bots[index]?.data,
      overview: item,
    }
  })
  const loading = agentsState.status === 'pending' && !agentsState.data
  const failed = agentsState.status === 'error' && !agentsState.data

  return (
    <div className="bold-page bold-sc" data-ui-page="screens">
      <header className="bold-sc-head">
        <h1>Screens</h1>
        <p className="bold-lede">
          Every agent works on its own screen. Watch it live, go back through what happened, or take
          over its desktop when it needs you.
        </p>
      </header>
      {overview.isError && (
        <p className="bold-sc-note" role="status">
          Score can’t read what the agents are doing right now.
        </p>
      )}
      {loading ? (
        <p className="bold-sc-note" role="status">
          Loading…
        </p>
      ) : failed ? (
        <p className="bold-sc-note" role="alert">
          Score can’t load the agents. Try again in a moment.
        </p>
      ) : cards.length === 0 ? (
        <p className="bold-sc-none-yet">
          <span>No agents yet.</span>{' '}
          <Link className="link" to="/b/agents?add=agent">
            Add your first agent
          </Link>
          , and what it works on shows here.
        </p>
      ) : (
        <div className="bold-sc-grid">
          {cards.map((card) => (
            <ScreenCard key={card.agent.id} card={card} />
          ))}
        </div>
      )}
    </div>
  )
}
