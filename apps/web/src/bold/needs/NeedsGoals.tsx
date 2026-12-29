import type { StartedGoal } from '@score/contract'
import { Link } from 'react-router'
import { boldChatLink, boldRoomLink } from '../bold-links.ts'
import { PAUSED } from '../goal/goal-words.ts'
import { PinCard } from '../room/PinCards.tsx'

/**
 * The goals that Score paused or that wait for an answer, as a group of the panel (decision 240). They ask nothing here: who does what, and Go on,
 * Change and End, are on the goal's card in its chat.
 */
export function NeedsGoals({ goals }: { goals: readonly StartedGoal[] }) {
  return (
    <section className="bold-needs-section" aria-label="Long work">
      <div className="bold-needs-head">
        <b>Long work</b>
      </div>
      <div className="bold-needs-slot bold-needs-fallback bold-needs-cards" data-protected="flex">
        {goals.map(({ id, agentId, roomId, jobId, name, room, text, paused }) => (
          <PinCard
            key={id}
            pinKey={`goal:${id}`}
            since={paused!.at}
            label={`${name}’s goal: ${PAUSED[paused!.reason]}`}
          >
            <div className="bold-request-head">
              <b>{PAUSED[paused!.reason]}</b>
            </div>
            <span>
              {name}’s goal{room ? ` in ${room}` : ''}: {text}
            </span>
            {paused!.note && <span>{paused!.note}</span>}
            <div className="row wrap">
              <Link
                className="btn sm primary"
                to={room ? boldRoomLink(roomId) : boldChatLink(agentId, jobId)}
              >
                Open the goal
              </Link>
            </div>
          </PinCard>
        ))}
      </div>
    </section>
  )
}
