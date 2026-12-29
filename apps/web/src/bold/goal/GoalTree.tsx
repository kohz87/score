import type { AgentSummary, GoalPart, GoalView } from '@score/contract'
import { Link } from 'react-router'
import { boldRoomLink } from '../bold-links.ts'
import { GoalGlyph } from './goal-parts.tsx'
import { isGuest, PART_WORDS, partTree, THIS_GOAL, type PartNode } from './goal-words.ts'

type OnIt = Pick<GoalView, 'room' | 'agents'>
/** Not one that has left the room, or the card: what it did still stands here. */
const isOutsider = ({ room, agents }: OnIt, id: string) =>
  isGuest(room, id) && agents.some(({ agentId }) => agentId === id)

/** Who does what in this round, from whom, and how far it is. A press on a name opens that agent's work. */
export function GoalTree({
  parts,
  agents,
  on,
  paused,
}: {
  parts: readonly GoalPart[]
  agents: readonly AgentSummary[]
  /** Of a goal in a room: who works on it for this goal only. */
  on: OnIt
  /** Nobody works now: what isn't done stands still. */
  paused: boolean
}) {
  return <Branch nodes={partTree(parts)} {...{ agents, on, paused }} />
}

function Branch({
  nodes,
  ...rest
}: {
  nodes: PartNode[]
  agents: readonly AgentSummary[]
  on: OnIt
  paused: boolean
}) {
  return (
    <ul className="goal-tree">
      {nodes.map(({ part, below }) => (
        <li key={part.id}>
          {part.own ? (
            <div className="goal-part goal-part--own">
              <span className="goal-part-words">{part.words}</span>
              <PartState part={part} paused={rest.paused} />
            </div>
          ) : part.chat ? (
            <Link className="goal-part" to={boldRoomLink(part.chat.roomId)}>
              <AgentPart part={part} {...rest} />
            </Link>
          ) : (
            <div className="goal-part">
              <AgentPart part={part} {...rest} />
            </div>
          )}
          {below.length > 0 && <Branch nodes={below} {...rest} />}
        </li>
      ))}
    </ul>
  )
}

const AgentPart = ({
  part,
  agents,
  on,
  paused,
}: {
  part: GoalPart
  agents: readonly AgentSummary[]
  on: OnIt
  paused: boolean
}) => (
  <>
    <GoalGlyph id={part.agentId} agents={agents} />
    <b>{part.name}</b>
    <span className="goal-part-words goal-wide">
      {[part.words, ...(isOutsider(on, part.agentId) ? [THIS_GOAL] : [])].join(' · ')}
    </span>
    <PartState part={part} paused={paused} />
  </>
)

function PartState({ part, paused }: { part: GoalPart; paused: boolean }) {
  const { state, waitsFor } = part
  const open = state === 'working' || state === 'waits'
  const works = state === 'working' && !paused
  return (
    <span className={`goal-part-state${works ? ' is-working' : ''}`}>
      {works && <i className="goal-spin" />}
      {state === 'done' && <span className="goal-met">✓</span>}
      {open && paused
        ? 'paused'
        : state === 'waits' && waitsFor
          ? `waits for ${waitsFor}`
          : PART_WORDS[state]}
    </span>
  )
}
