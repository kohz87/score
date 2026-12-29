import type { ScoreDb } from '../../db/index.ts'
import type { GoalGitPlace, WorkChat } from '../../domain/goals/work/place.ts'
import { HttpError } from '../../errors.ts'
import { folderOfChat } from '../copies/copy-chat.ts'
import type { GitSetup } from './git-setup.ts'

/** The folder that a goal of a chat works from: the project of its room, or that of the agent who starts. */
export function createGoalGit(db: ScoreDb, setup: GitSetup): GoalGitPlace {
  const refOf = (chat: WorkChat) => db.read((sqlite) => folderOfChat(sqlite, chat)).ref
  return {
    async stateOf(chat) {
      try {
        return await setup.stateOf(refOf(chat))
      } catch (error) {
        // The home folder, one that is gone: whoever opens it says why.
        if (error instanceof HttpError) return { state: 'cant', why: error.message }
        throw error
      }
    },
    look: async (chat, choices) => setup.look(refOf(chat), choices),
    setUp: async (chat, seen, choices) => setup.setUp(refOf(chat), seen, choices),
  }
}
