import type { GoalView } from '@score/contract'

/** Where a goal of a room is worked on: the room's folder, else the own one of the agent who starts (decision 257). */
export function GoalFolder({ goal, starts }: { goal: GoalView; starts: string }) {
  const folder = goal.room?.folders[starts]
  if (!folder) return null
  return (
    <div>
      <span className="goal-label">Project folder</span>
      <p className="goal-folder">
        <span className="goal-mono">{folder.path}</span>{' '}
        <span className="goal-quiet">
          {folder.owner === null
            ? 'the folder of this room'
            : `${folder.owner}’s own folder, this room has none`}
        </span>
      </p>
    </div>
  )
}
