import type { GoalGit, GoalGitSet } from '@score/contract'
import { useState } from 'react'
import { useGoalPlaceLook } from './goal-work-queries.ts'

/** What was saved by the press on this card. */
export type GitDone = Pick<Extract<GoalGitSet, { state: 'set' }>, 'files' | 'out'>

/** The folder a goal would work in, and whether it has the Git for that (decision 258). `on`: false asks nothing. */
export function useGoalGit(id: string, on: boolean) {
  const { place, again } = useGoalPlaceLook(id, on)
  const [done, setDone] = useState<GitDone | null>(null)
  const git: GoalGit | null = place?.git ?? null
  const isThere = git === null || git.state === 'ready' || git.state === 'made'
  return {
    ...{ place, git, done, again },
    /** The goal can't begin. Until the server has said so, it isn't: Start asks once more. */
    missing: done === null && !isThere,
    set(saved: GitDone) {
      setDone(saved)
      void again()
    },
  }
}
export type GoalGitState = ReturnType<typeof useGoalGit>
