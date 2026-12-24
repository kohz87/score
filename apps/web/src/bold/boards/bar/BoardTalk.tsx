import type { AgentSummary, Room } from '@score/contract'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../../components/AgentGlyph.tsx'
import { StopIcon } from '../../../components/StopIcon.tsx'
import { questionsQuery } from '../../../data/question-queries.ts'
import { useStreamQuery, useStreamQueryRefetch } from '../../../data/query-client.ts'
import { useApprovals } from '../../../routes/chat/approval-answers.ts'
import { stopReplies } from '../../../routes/chat/stop-replies.ts'
import { agentDisplayName } from '../../bold-agents.ts'
import { boldRoomLink } from '../../bold-links.ts'
import { groupNeedsYou } from '../../chats/chat-model.ts'
import { roomChatMessagesQuery } from '../../room/chat-page-queries.ts'
import { roomJobsQuery } from '../../room/room-queries.ts'
import { remember, remembered } from '../remembered.ts'
import { asksIn, talkOf } from './talk-model.ts'

/**
 * The talk of a board, over its bar: one line for the agent that is chosen there, and one for each other that is working on
 * this board or asks something. Folded: only those.
 */
export function BoardTalk({
  chats,
  agents,
  agentId,
  folded,
}: {
  chats: readonly Room[]
  agents: readonly AgentSummary[]
  agentId: string | undefined
  folded: boolean
}) {
  const approvals = useApprovals().data ?? []
  const questions = useStreamQuery(questionsQuery).data ?? []
  return chats.flatMap((room) => {
    const agent = agents.find(({ id }) => id === room.leadAgentId)
    if (!agent) return []
    const asks = asksIn(room, approvals, questions)
    const mine = !folded && agent.id === agentId
    if (!mine && !asks && !room.activeAgents.length) return []
    return <ChatLine key={room.id} room={room} agent={agent} asks={asks} answers={mine} />
  })
}

function ChatLine({
  room,
  agent,
  asks,
  answers,
}: {
  room: Room
  agent: AgentSummary
  /** A question or a request of it waits for the person. */
  asks: boolean
  /** What it said last is shown too. */
  answers: boolean
}) {
  const query = roomChatMessagesQuery(room.id)
  const messages = useStreamQuery(query).data?.items
  const readAgain = useStreamQueryRefetch(query)
  const jobs = useStreamQuery(roomJobsQuery(room.id)).data ?? []
  const [closed, setClosed] = useState(() => remembered(`closed.${room.id}`))
  const [stopping, setStopping] = useState<'now' | 'failed' | null>(null)
  const talk = messages ? talkOf(messages) : null
  const answer = answers && talk?.is === 'answered' && talk.id !== closed ? talk : null
  const name = agentDisplayName(agent)

  // Seen here is seen: the chat doesn't stay unread for it.
  const unseen = answer !== null && room.unread > 0 ? answer.id : null
  useEffect(() => {
    if (unseen !== null && document.visibilityState === 'visible') void readAgain()
  }, [unseen, readAgain])
  const working = talk?.is === 'working' ? talk.replies : null
  const reply = working?.join(' ') ?? null
  const [stopped, setStopped] = useState(reply)
  if (stopped !== reply) {
    setStopped(reply)
    setStopping(null)
  }

  const stop = working && (
    <button
      type="button"
      className="board-talk-stop"
      data-protected="inline-flex"
      disabled={stopping === 'now'}
      onClick={() => {
        setStopping('now')
        stopReplies(room.id, working).catch(() => setStopping('failed'))
      }}
    >
      <StopIcon /> {stopping === 'now' ? 'Stopping…' : 'Stop'}
    </button>
  )
  const chat = (
    <Link className="board-talk-link" to={boldRoomLink(room.id)}>
      Open the chat
    </Link>
  )
  const face = <AgentGlyph agent={agent} size="xs" bare decorative />
  if (asks || groupNeedsYou(room, jobs, [], []))
    return (
      <div className="board-talk board-talk-asks" data-protected="flex" role="status">
        {face}
        <span className="board-talk-words">{name} needs you.</span>
        {/* The bell opens over the board, with the cards that answer it. */}
        <Link className="board-talk-link" to={{ search: '?needs' }}>
          Answer
        </Link>
        {stop}
      </div>
    )
  if (working)
    return (
      <div className="board-talk" role="status">
        {face}
        <span className="board-talk-words">
          {stopping === 'failed'
            ? 'Couldn’t stop it. It may have just finished.'
            : `${name} is drawing…`}
        </span>
        {chat}
        {stop}
      </div>
    )
  if (answers && talk?.is === 'asked')
    return (
      <div className="board-talk" role="status">
        {face}
        <span className="board-talk-words">Asked {name}.</span>
        {chat}
      </div>
    )
  if (!answer) return null
  return (
    <div className="board-talk" role="status">
      {face}
      <span className="board-talk-words" dir="auto" title={answer.words}>
        {answer.words || `${name} is done.`}
      </span>
      {chat}
      <button
        type="button"
        className="board-bar-icon"
        aria-label="Close the answer"
        onClick={() => {
          remember(`closed.${room.id}`, answer.id)
          setClosed(answer.id)
        }}
      >
        ×
      </button>
    </div>
  )
}
