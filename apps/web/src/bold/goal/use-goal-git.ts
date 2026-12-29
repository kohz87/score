import type { GoalGit, GoalGitSet, GoalPlaceResponse, GoalView } from '@score/contract'
import { useState } from 'react'
import { useGoalPlaceLook } from './goal-work-queries.ts'

/** What was saved by the press on this card. */
export type GitDone = Pick<Extract<GoalGitSet, { state: 'set' }>, 'files' | 'out'>
/** A folder as the card knows it: whose it is when that agent starts, and what tells it from another. */
export interface GitFolder {
  starts: string
  folder: string
}

/**
 * The folder a goal would work in, and whether it has the Git for that (decision 258). Another agent who starts can mean another folder
 * (decision 257), so all of it is of the folder that is shown. `on`: false asks nothing.
 */
export function useGoalGit(goal: Pick<GoalView, 'id' | 'room'>, starts: string, on: boolean) {
  const folder = goal.room?.folders[starts]?.path ?? `of ${starts}`
  const { place, pending, again } = useGoalPlaceLook(goal.id, { starts, folder, on })
  const [last, setLast] = useState<{ folder: string; place: GoalPlaceResponse } | null>(null)
  if (place !== null && (last?.place !== place || last.folder !== folder))
    setLast({ folder, place })
  const [set, setSet] = useState<Readonly<Record<string, GitDone>>>({})
  // The same folder with another agent: what is known of it holds.
  const known = place ?? (pending && last?.folder === folder ? last.place : null)
  const git: GoalGit | null = known?.git ?? null
  const done = set[folder] ?? null
  const isThere = git === null || git.state === 'ready' || git.state === 'made'
  return {
    ...{ at: { starts, folder } satisfies GitFolder, place: known, git, done, again },
    /** What was shown of the folder before, while this one is looked at: it keeps its room on the card. */
    before:
      known === null && pending && last ? { place: last.place, done: set[last.folder] } : null,
    /** The goal can't begin. Until the server has said so, it isn't: Start asks once more. */
    missing: done === null && !isThere,
    /** Ends when the card knows the folder as it is now, so all that changes on it changes at once. */
    async set(where: GitFolder, saved: GitDone) {
      setSet((all) => ({ ...all, [where.folder]: saved }))
      await again()
    },
  }
}
export type GoalGitState = ReturnType<typeof useGoalGit>
