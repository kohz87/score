import type { CopyBlocker, HermesCopyPreview, Room } from '@score/contract'
import { Link } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { roomsQuery } from '../../routes/chat/queries.ts'
import { blockerLink } from '../agent-page/engine-change-model.ts'
import { HermesCommands } from './HermesCommands.tsx'

const WORDS: Readonly<Record<CopyBlocker['kind'], string | null>> = {
  room: 'it is in this room',
  lead: 'it leads this room',
  schedule: 'this runs on a schedule',
  workflow: 'it has a step in this workflow',
  task: 'this task is given to it',
  run: 'this isn’t finished',
  hermes_job: 'this job is still on in Hermes',
  hermes_task: 'this task is running in Hermes',
  hermes_ready: 'Hermes can start this task at any time, so hold it there first',
  // Its label says it all.
  hermes_part: null,
}

/**
 * Where a person can end it. The server names only a kind and an id: a room that Score knows has a page, and an id that
 * could be anything else gets no link rather than one that leads nowhere.
 */
function linkOf({ kind, id, label }: CopyBlocker, rooms: readonly Room[], agentId: string) {
  if (id === 'more' || kind.startsWith('hermes_')) return null
  if (kind === 'schedule' || kind === 'workflow' || kind === 'task')
    return blockerLink({ kind, id, label, target: kind }, agentId)
  const room = rooms.find((one) => one.id === id)
  return room
    ? blockerLink(
        { kind: 'room', id, label, target: room.kind === 'direct' ? 'direct' : 'room' },
        agentId,
      )
    : null
}

export function BlockerList({
  blockers,
  agentId,
}: {
  blockers: readonly CopyBlocker[]
  agentId: string
}) {
  const known = useStreamQuery(roomsQuery).data
  const rooms = known ? [...known.rooms, ...known.directs] : []
  return (
    <ul aria-label="What is in the way">
      {blockers.map((blocker) => {
        const { kind, id, label } = blocker
        const link = linkOf(blocker, rooms, agentId)
        const words = id === 'more' ? null : WORDS[kind]
        return (
          <li key={`${kind} ${id}`}>
            {link ? (
              <Link className="link" to={link}>
                {label}
              </Link>
            ) : (
              <b>{label}</b>
            )}
            {words && `: ${words}`}
          </li>
        )
      })}
    </ul>
  )
}

/** Step 3: what is in the way, and what the person does in Hermes. */
export function MoveFirst({
  preview,
  reading,
  onLook,
}: {
  preview: HermesCopyPreview
  reading: boolean
  onLook: () => void
}) {
  const { blockers, first, agentId } = preview
  return (
    <>
      <p>
        <b>Score never changes your Hermes.</b> What has to change there you do yourself, in a
        terminal.
      </p>
      {blockers.length > 0 ? (
        <section className="bold-move-block" aria-labelledby="move-blockers">
          <h4 id="move-blockers">In the way</h4>
          <BlockerList blockers={blockers} agentId={agentId} />
        </section>
      ) : (
        <p role="status">Nothing is in the way.</p>
      )}
      {first.length > 0 && (
        <section className="bold-move-block" aria-labelledby="move-commands">
          <h4 id="move-commands">Commands for Hermes</h4>
          <HermesCommands commands={first} />
        </section>
      )}
      <div>
        <button type="button" className="btn" disabled={reading} onClick={onLook}>
          {reading ? 'Looking…' : 'Look again'}
        </button>
      </div>
    </>
  )
}
