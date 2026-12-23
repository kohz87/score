import type { CopyBlocker, HermesCopyPreview } from '@score/contract'
import { Link } from 'react-router'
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

/** Where a person can end it, as the server says. What stands in Hermes has no page here. */
const linkOf = ({ id, label, target = null }: CopyBlocker, agentId: string) =>
  blockerLink({ kind: 'run', id, label, target }, agentId)

export function BlockerList({
  blockers,
  agentId,
}: {
  blockers: readonly CopyBlocker[]
  agentId: string
}) {
  return (
    <ul aria-label="What is in the way">
      {blockers.map((blocker) => {
        const { kind, id, label } = blocker
        const link = linkOf(blocker, agentId)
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
  const tasks = preview.parts.some(({ part, items }) => part === 'tasks' && items.length > 0)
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
      {tasks && (
        <p>
          <b>Its tasks also stay in Hermes.</b> A task that waits or is on hold there can still
          start after the move, as soon as somebody lets go of it or what it waits for is done. Then
          it is done twice. Hold it there with its command, or archive it there, and don’t let go of
          it.
        </p>
      )}
      <div>
        <button type="button" className="btn" disabled={reading} onClick={onLook}>
          {reading ? 'Looking…' : 'Look again'}
        </button>
      </div>
    </>
  )
}
