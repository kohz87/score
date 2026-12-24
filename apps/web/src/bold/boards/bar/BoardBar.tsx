import type { AgentSummary, BoardItem } from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { LoadProblem } from '../../../components/LoadProblem.tsx'
import { useStreamQuery, useStreamQueryRefetch } from '../../../data/query-client.ts'
import { agentsQuery } from '../../../routes/chat/queries.ts'
import { useTurnedOffAgents } from '../../../routes/team/turned-off.ts'
import { agentDisplayName, canTalkTo } from '../../bold-agents.ts'
import { ChevronIcon } from '../../BoldIcons.tsx'
import { useKeyboardRoom } from '../../use-keyboard-room.ts'
import { useDrawers } from '../boards-queries.ts'
import { remember, remembered } from '../remembered.ts'
import { AskField } from './AskField.tsx'
import { BoardAgentMenu, drawingSwitch } from './BoardAgentMenu.tsx'
import { BoardTalk } from './BoardTalk.tsx'
import { askOf } from './board-ask.ts'
import { useBoardChats } from './board-chats.ts'
import { useBarRoom } from './use-bar-room.ts'
import './board-bar.css'

const NO_AGENTS: AgentSummary[] = []

/** The chat bar over a board (RT.U3-15): who is asked, with which model, what for, and what they say. */
export function BoardBar({
  board,
  chosen,
  say,
  onLeave,
}: {
  board: { id: string; name: string }
  /** The cards that are chosen on the board; what is asked may be about them. */
  chosen: readonly BoardItem[]
  /** For a screen reader. */
  say: (words: string) => void
  /** Escape: back to the canvas. */
  onLeave: () => void
}) {
  const bar = useRef<HTMLElement>(null)
  const list = useStreamQuery(agentsQuery)
  const refetch = useStreamQueryRefetch(agentsQuery)
  const agents = list.data ?? NO_AGENTS
  const turnedOff = useTurnedOffAgents(agents)
  const there = agents.filter((agent) => canTalkTo(agent) && !turnedOff.has(agent.id))
  const access = useDrawers(there)
  const { drawers, may } = access
  const chats = useBoardChats(board.id)
  const [picked, setPicked] = useState(() => remembered('asked'))
  const [folded, setFolded] = useState(() => remembered('folded') === 'yes')
  /** It was unfolded just now: the field takes the focus. */
  const [opened, setOpened] = useState(false)

  // Whoever was asked last; the first one only once it is known that nobody else comes before.
  const last = there.find(({ id }) => id === picked)
  const waits = last ? may.get(last.id) === undefined : access.pending
  const agent = drawers.find(({ id }) => id === picked) ?? (waits ? undefined : drawers[0])
  if (agent && agent.id !== picked && !last) setPicked(agent.id)
  function pick(id: string) {
    setPicked(id)
    remember('asked', id)
  }

  useBarRoom(bar)
  const [inBar, setInBar] = useState(false)
  useEffect(() => {
    const onFocus = ({ target }: FocusEvent) =>
      setInBar(bar.current?.contains(target as Node) ?? false)
    document.addEventListener('focusin', onFocus)
    return () => document.removeEventListener('focusin', onFocus)
  }, [])
  // Not while a card is written on: it would move away from under the finger.
  useKeyboardRoom(inBar)

  function fold(now: boolean) {
    setFolded(now)
    setOpened(!now)
    remember('folded', now ? 'yes' : 'no')
    if (now) onLeave()
  }
  // A list that isn't there says nothing about who may draw: not "turn it on", but what went wrong.
  const read = list.data
    ? access
    : { pending: list.status === 'pending', error: list.error, retry: () => void refetch() }

  return (
    <section ref={bar} className="board-bar" aria-label="Ask an agent to draw">
      <BoardTalk chats={chats} agents={agents} agentId={agent?.id} folded={folded} />
      {folded ? (
        <button
          type="button"
          className="board-bar-line"
          aria-expanded={false}
          onClick={() => fold(false)}
        >
          <span className="board-bar-name">
            {askOf(board.id).now().text.trim() ||
              (agent ? `Ask ${agentDisplayName(agent)}…` : 'Ask an agent…')}
          </span>
          <ChevronIcon />
        </button>
      ) : agent ? (
        <AskField
          {...{ board, chosen, agent, chats, say, onLeave }}
          focusFirst={opened}
          agentMenu={<BoardAgentMenu agents={there} may={may} agent={agent} onPick={pick} />}
          onAsked={() => remember('asked', agent.id)}
          onFold={() => fold(true)}
        />
      ) : (
        <div className="board-bar-note">
          {read.error ? (
            <LoadProblem error={read.error} what="which agents may draw" onRetry={read.retry} />
          ) : read.pending || waits ? (
            <p role="status">Looking for agents that may draw…</p>
          ) : there.length === 0 ? (
            <p>
              There is no agent to ask yet. <Link to="/b/agents">Add one on the Agents page.</Link>
            </p>
          ) : there.length === 1 ? (
            <p>
              {agentDisplayName(there[0]!)} may not draw yet.{' '}
              <Link to={drawingSwitch(there[0]!.id)}>Turn on drawing</Link>
            </p>
          ) : (
            <>
              <p>No agent may draw yet. Choose one to turn it on.</p>
              <BoardAgentMenu agents={there} may={may} agent={undefined} onPick={pick} />
            </>
          )}
        </div>
      )}
    </section>
  )
}
