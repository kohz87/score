import {
  GoalGitLookRequestSchema,
  GoalGitLookSchema,
  GoalGitSetRequestSchema,
  GoalGitSetSchema,
  type GoalGitChoices,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import { gitWords } from '../code/copies/copy-words.ts'
import type { ScoreDb } from '../db/index.ts'
import { agentsOf } from '../domain/goals/orders.ts'
import { goalRow, newestOrders } from '../domain/goals/store.ts'
import type { GoalPlace, WorkChat } from '../domain/goals/work/place.ts'
import { HttpError } from '../errors.ts'

const ParamsSchema = z.object({ id: z.string().min(1) })

/** The chat a goal is in, with the agent whose folder is meant: `starts`, who may not be kept yet, or who starts by its newest card. */
export const chatOfGoal = (db: ScoreDb, id: string, starts?: string): WorkChat =>
  db.read((sqlite) => {
    const goal = goalRow(sqlite, id)
    const kept = newestOrders(sqlite, id).orders.starts
    const agentId = starts ?? kept
    if (agentId !== kept && !agentsOf(sqlite, id).some((one) => one.agentId === agentId))
      throw new HttpError(409, 'conflict', 'This agent can’t start the goal.')
    return { jobId: goal.job_id, agentId }
  })

/** Before Start: without Git the goal would only pause at once. */
export async function assertHasGit(
  db: ScoreDb,
  place: Pick<GoalPlace, 'git'> | undefined,
  id: string,
): Promise<void> {
  if (!place?.git) return
  const missing = gitWords(await place.git.stateOf(chatOfGoal(db, id)))
  if (missing !== null) throw new HttpError(409, 'conflict', missing)
}

/** Git for a goal's folder that has none (decision 258): what would be saved, and the person's press. Only for a paired browser. */
export function registerGoalGitRoutes(
  app: FastifyInstance,
  { db, place }: { db: ScoreDb; place: Pick<GoalPlace, 'git'> | undefined },
): void {
  const guard = { preHandler: [humanGuard(app.pairing)] }
  const at = (id: string, starts: string | undefined) => {
    const chat = chatOfGoal(db, id, starts)
    const { state } = db.read((sqlite) => goalRow(sqlite, id))
    if (state !== 'filling' && state !== 'paused')
      throw new HttpError(409, 'conflict', 'This goal is at work or over, so its folder stays as it is.') // prettier-ignore
    if (!place?.git) throw new HttpError(409, 'conflict', 'Score can’t set up Git here.')
    return { git: place.git, chat }
  }
  const choices = ({ save, leave }: GoalGitChoices) => ({ save: new Set(save), leave: new Set(leave) }) // prettier-ignore
  // It only looks. The choices can be longer than an address may be.
  app.post('/api/goals/:id/git/look', guard, async (request) => {
    const { starts, ...chosen } = GoalGitLookRequestSchema.parse(request.body)
    const { git, chat } = at(ParamsSchema.parse(request.params).id, starts)
    return GoalGitLookSchema.parse(await git.look(chat, choices(chosen)))
  })
  app.post('/api/goals/:id/git', guard, async (request) => {
    const { seen, starts, ...chosen } = GoalGitSetRequestSchema.parse(request.body)
    const { git, chat } = at(ParamsSchema.parse(request.params).id, starts)
    return GoalGitSetSchema.parse(await git.setUp(chat, seen, choices(chosen)))
  })
}
