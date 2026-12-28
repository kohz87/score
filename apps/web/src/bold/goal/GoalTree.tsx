import type { AgentSummary, GoalPart } from '@score/contract'
import { Link } from 'react-router'
import { boldChatLink, boldOneToOneLink } from '../bold-links.ts'
import { GoalGlyph } from './goal-parts.tsx'
import { PART_WORDS, partTree, type PartNode } from './goal-words.ts'

/** Who does what in this round, from whom, and how far it is. A press on a name opens that agent's work. */
export function GoalTree({
  parts,
  agents,
  paused,
}: {
  parts: readonly GoalPart[]
  agents: readonly AgentSummary[]
  /** Nobody works now: what isn't done stands still. */
  paused: boolean
}) {
  return <Branch nodes={partTree(parts)} {...{ agents, paused }} />
}

function Branch({
  nodes,
  ...rest
}: {
  nodes: PartNode[]
  agents: readonly AgentSummary[]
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
            <Link
              className="goal-part"
              to={
                part.chat.jobId
                  ? boldChatLink(part.agentId, part.chat.jobId)
                  : boldOneToOneLink(part.agentId)
              }
            >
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
  paused,
}: {
  part: GoalPart
  agents: readonly AgentSummary[]
  paused: boolean
}) => (
  <>
    <GoalGlyph id={part.agentId} agents={agents} />
    <b>{part.name}</b>
    <span className="goal-part-words goal-wide">{part.words}</span>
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
