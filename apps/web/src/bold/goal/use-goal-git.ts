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

const isThere = (git: GoalGit | null) =>
  git === null || git.state === 'ready' || git.state === 'made'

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
  return {
    ...{ at: { starts, folder } satisfies GitFolder, place: known, git, done, again },
    /** Nothing is asked: the card says nothing of Git. */
    off: !on,
    /** There is no answer yet. Without one, and not `looking`, it couldn't be looked at. */
    looking: known === null && pending,
    /** Git was missing or was set up in the folder before, while this one is looked at. */
    wasShown:
      known === null &&
      pending &&
      last !== null &&
      (set[last.folder] !== undefined || !isThere(last.place.git)),
    /** The goal can't begin. Until the server has said so, it isn't: Start asks once more. */
    missing: done === null && !isThere(git),
    /** Ends when the card knows the folder as it is now, so all that changes on it changes at once. */
    async set(where: GitFolder, saved: GitDone) {
      setSet((all) => ({ ...all, [where.folder]: saved }))
      await again()
    },
  }
}
export type GoalGitState = ReturnType<typeof useGoalGit>
