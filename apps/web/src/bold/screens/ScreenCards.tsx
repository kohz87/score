import type { AgentSummary, BotScreenStatus, WatchOverviewItem } from '@score/contract'
import type { UseQueryResult } from '@tanstack/react-query'
import { useMemo, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { SharedBrowserSettings } from '@score/contract'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { useStreamQuery } from '../../data/query-client.ts'
import { surfaceLabels } from '../../routes/watch/watch-model.ts'
import {
  botScreenFrameUrl,
  lastStepsQuery,
  SHARED_BROWSER,
} from '../../routes/watch/watch-queries.ts'
import { boldAgentScreenLink, SHARED_BROWSER_LINK } from '../bold-links.ts'
import { notOffered } from '../shared-browser/shared-browser-queries.ts'
import { RailIcon } from '../shell/RailIcon.tsx'
import { deskAt } from './desk-lines.ts'
import { Desk, DeskLine, SmallDesk } from './Desk.tsx'
import { cardLine, isOwnScreen, screenKind } from './screen-state.ts'

// The cards of the Screens page (prototype `V.screens`): one per desktop, then the shared browser and this computer.

export type Card = {
  agent: AgentSummary
  name: string
  bot: BotScreenStatus | undefined
  /** The desktop's state couldn't be read, so nobody knows whether a person is at it. */
  unknown: boolean
  overview: WatchOverviewItem | undefined
}

/** A screen of Score's own that a person can turn on. */
export const isSwitchedOff = ({ bot }: Card) => bot?.why === 'switched_off'
const hasOwnScreen = (card: Card) =>
  isOwnScreen(card.agent, card.bot) && card.bot !== undefined && !isSwitchedOff(card)

/** Whether there is a desktop to show: it has one now, or the agent has once opened a terminal, a file or a page. */
export function hasDesktop(card: Card): boolean {
  const { bot, overview } = card
  return (
    bot?.state === 'running' ||
    bot?.state === 'human' ||
    bot?.state === 'sandboxed' ||
    hasOwnScreen(card) ||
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

/** What a small desktop shows: the live picture, words while a person holds it, or `off`. */
function CardDesk({
  id,
  name,
  bot,
  unknown,
  off,
}: {
  id: string
  name: string
  bot: BotScreenStatus | undefined
  unknown: boolean
  off: ReactNode
}) {
  if (bot?.state === 'running')
    return (
      <img
        className="bold-sc-img"
        src={botScreenFrameUrl(id, bot.frameSeq)}
        alt={`${name}, live`}
        draggable={false}
      />
    )
  if (bot?.state === 'human')
    return <DeskLine>Someone has taken over this desktop. Score hides it while they work.</DeskLine>
  // Until the desktop's state is known, a person may be using it: no picture of any kind yet.
  if (!bot)
    return (
      <DeskLine>
        {unknown ? 'Score can’t tell what is on this screen.' : 'Checking the screen…'}
      </DeskLine>
    )
  return off
}

type ChipTone = 'live' | 'control' | 'quiet'
function Chip({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  const held = tone === 'control'
  return (
    <span
      className={`bold-sc-chip${held ? ' bold-sc-control' : ''}`}
      data-tone={tone}
      data-protected={held ? 'inline-flex' : undefined}
    >
      {children}
    </span>
  )
}

export function ScreenCard({ card }: { card: Card }) {
  const { agent, bot, overview, name } = card
  const held = bot?.state === 'human'
  const live = bot?.state === 'running' || Boolean(overview?.live)
  const chip = held ? 'Someone has control' : live ? 'live' : 'idle'
  const doing = overview?.status || 'Nothing going on'
  const kind = screenKind(agent, bot)
  const surface = overview?.surface
  // As it was done, whatever screen the agent has by now (DT-28).
  const at = overview?.desktop ? 'Desktop' : surface && surfaceLabels[surface]
  const own = hasOwnScreen(card) ? cardLine(bot, name) : null
  return (
    <Link
      className="bold-sc-card"
      to={boldAgentScreenLink(agent.id)}
      aria-label={`${name}, ${chip}. Open screen`}
    >
      <Desk small>
        <CardDesk
          {...{ bot, unknown: card.unknown, id: agent.id, name: `${name}’s ${kind}` }}
          off={<LastStep agentId={agent.id} />}
        />
      </Desk>
      <span className="bold-sc-who">
        <AgentGlyph agent={agent} size="xs" bare decorative />
        <b className="bold-sc-name">
          {name}’s {kind}
        </b>
        <Chip tone={held ? 'control' : live ? 'live' : 'quiet'}>{chip}</Chip>
      </span>
      <span className="bold-sc-doing">{own ?? (at ? `${at} · ${doing}` : doing)}</span>
    </Link>
  )
}

function OtherCard({
  name,
  what,
  chip,
  tone = 'quiet',
  to,
  label,
  children,
}: {
  name: string
  what: string
  chip: string
  tone?: ChipTone
  /** Without it there is nothing to open. */
  to?: string
  label?: string
  children: ReactNode
}) {
  const className = `bold-sc-card${tone === 'quiet' ? ' bold-sc-off' : ''}`
  const face = (
    <>
      <Desk small>{children}</Desk>
      <span className="bold-sc-who">
        <RailIcon view="screens" size={16} />
        <b className="bold-sc-name">{name}</b>
        <Chip tone={tone}>{chip}</Chip>
      </span>
      <span className="bold-sc-doing">{what}</span>
    </>
  )
  return to ? (
    <Link className={className} to={to} aria-label={label}>
      {face}
    </Link>
  ) : (
    <div className={className}>{face}</div>
  )
}

/** One browser for the person and the agents. A Score that can't offer it says so, and has nothing to open. */
export function SharedBrowserCard({
  settings,
  status,
}: {
  settings: UseQueryResult<SharedBrowserSettings>
  status: UseQueryResult<BotScreenStatus>
}) {
  const shared = { name: 'Shared browser', what: 'You and the agents, one browser' }
  if (!settings.data && (notOffered(settings.error) || settings.isPending))
    return (
      <OtherCard {...shared} chip="off">
        <DeskLine>{settings.isPending ? 'Checking…' : 'Off. This Score can’t offer it.'}</DeskLine>
      </OtherCard>
    )
  const bot = settings.data?.on ? status.data : undefined
  const [chip, tone]: [string, ChipTone] = !settings.data
    ? ['unknown', 'quiet']
    : !settings.data.on
      ? ['off', 'quiet']
      : bot?.state === 'human'
        ? ['Someone has control', 'control']
        : bot?.control
          ? ['You have control', 'control']
          : bot?.state === 'running'
            ? ['live', 'live']
            : ['idle', 'quiet']
  const user = bot?.agent && !bot.control ? `${bot.agent.name} drives` : null
  const where = bot?.address ? cardLine(bot, '') : null
  return (
    <OtherCard
      {...{ ...shared, chip, tone, to: SHARED_BROWSER_LINK }}
      what={[user, where].filter(Boolean).join(' · ') || shared.what}
      label={`Shared browser, ${chip}. Open`}
    >
      {settings.data?.on ? (
        <CardDesk
          {...{ bot, unknown: status.isError, id: SHARED_BROWSER, name: 'Shared browser' }}
          off={
            <DeskLine>
              {bot?.starting
                ? 'Starting…'
                : bot?.why
                  ? 'It can’t start now.'
                  : 'Nobody uses it now.'}
            </DeskLine>
          }
        />
      ) : (
        <DeskLine>
          {settings.data
            ? 'Off. Turn it on here.'
            : 'Score can’t read this now. Open it to see why.'}
        </DeskLine>
      )}
    </OtherCard>
  )
}

export function ThisComputerCard() {
  return (
    <OtherCard
      name="This computer"
      what="More in Settings › Computer"
      chip="off"
      to="/b/settings/computer"
      label="This computer, off. Open Settings, Computer"
    >
      <DeskLine>Off. Agents can’t use your own desktop yet.</DeskLine>
    </OtherCard>
  )
}
