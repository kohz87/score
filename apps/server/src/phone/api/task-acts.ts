import {
  AppActRequestSchema,
  AppEditRequestSchema,
  AppSentSchema,
  type AppTaskMove,
  type TaskDetail,
} from '@score/contract'
import type { FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isScoreTask } from '../../domain/ownership.ts'
import { readTaskRow } from '../../domain/score-tasks/rows.ts'
import { HttpError } from '../../errors.ts'
import { asked, phoneIn, stillAllowed, type Part } from './context.ts'
import { dropSent } from '../store.ts'
import { Sends } from './sends.ts'
import { ON_THE_WEB, possible } from './task-moves.ts'
import { assertAgent, readTask } from './tasks.ts'

// What a press on the phone does to a task (decisions 230 and 234). In the transaction that writes: is the phone linked still, does the
// task stand as it was shown, and is this among the moves that are possible now. The key is written down there too, so a press whose
// answer was lost is the same press.

const CHANGED = 'This task was changed since you read it. Read it again.'
const NOT_NOW = 'That isn’t possible for this task right now.'
const SIGN = 'Read what its agent gets, then start it with your finger.'
export const taskActRoutes: Part = (app, deps) => {
  const { db, clock } = deps
  const sends = new Sends(db)
  const Params = z.object({ taskId: z.string().min(1).max(256) })

  function assertPossible(sqlite: DatabaseSync, task: TaskDetail, action: AppTaskMove): void {
    const { moves, onlyInScore } = possible(sqlite, task)
    const found = moves.find((move) => move.action === action)
    if (found?.asks === 'finger') throw new HttpError(403, 'not_signed', SIGN)
    if (!found && onlyInScore) throw new HttpError(403, 'only_in_score', onlyInScore)
    if (!found) throw new HttpError(409, 'conflict', NOT_NOW)
  }
  /** Once for its key, in one transaction with what `act` writes. */
  const press = (
    request: FastifyRequest,
    { taskId, key, body }: { taskId: string; key: string; body: object },
    look: (sqlite: DatabaseSync) => void,
    act: (still: (sqlite: DatabaseSync) => void) => Promise<unknown>,
  ) => {
    const still = stillAllowed(request)
    return sends.once(
      { phoneId: phoneIn(request).id, key, body: { taskId, ...body } },
      async (_id, keep) => {
        // Before the act too, which knows nothing of a task that isn't Score's.
        db.read(look)
        await act((sqlite) => {
          still(sqlite)
          look(sqlite)
          keep(sqlite, taskId, new Date(clock()).toISOString())
        })
        return { id: taskId }
      },
    )
  }

  app.post('/tasks/:taskId/act', async (request) => {
    const { taskId } = asked(Params, request.params)
    const { key, ...body } = asked(AppActRequestSchema, request.body)
    const { action, seen, text } = body
    // Its work changes a task all the time, so a Stop is for the try that ran when the person looked, and for no later one.
    const strict = action !== 'stop'
    const look = (sqlite: DatabaseSync) => {
      const task = readTask(sqlite, taskId, clock())
      if (!isScoreTask(taskId)) throw new HttpError(403, 'only_in_score', ON_THE_WEB.hermes)
      // These say something and move nothing, so nothing that happened meanwhile stands against them.
      if (action === 'comment' || action === 'opened') return
      if (action === 'stop' && (readTaskRow(sqlite, taskId)?.started_at ?? '') > seen)
        throw new HttpError(409, 'changed', CHANGED)
      if (strict && task.updatedAt !== seen) throw new HttpError(409, 'changed', CHANGED)
      assertPossible(sqlite, task, action)
    }
    const sent = await press(request, { taskId, key, body }, look, async (still) => {
      try {
        await deps.actOnTask({ taskId, action, ...(text === undefined ? {} : { text }) }, still)
      } catch (error) {
        // The Stop is written down and its engine didn't take it: the work may go on, and pressing again has to reach the engine.
        if (action === 'stop') db.tx((sqlite) => dropSent(sqlite, phoneIn(request).id, key))
        throw error
      }
    })
    return AppSentSchema.parse(sent)
  })

  app.post('/tasks/:taskId/edit', async (request) => {
    const { taskId } = asked(Params, request.params)
    const { key, ...body } = asked(AppEditRequestSchema, request.body)
    const { agentId, when, check, seen } = body
    const look = (sqlite: DatabaseSync) => {
      const task = readTask(sqlite, taskId, clock())
      if (isScoreTask(taskId) && task.updatedAt !== seen)
        throw new HttpError(409, 'changed', CHANGED)
      const { edits, onlyInScore } = possible(sqlite, task)
      const wants = [
        ...(agentId === undefined ? [] : (['who'] as const)),
        ...(when === undefined ? [] : (['when'] as const)),
        ...(check === undefined ? [] : (['check'] as const)),
      ]
      if (wants.every((one) => edits.includes(one))) return
      if (onlyInScore === ON_THE_WEB.hermes) throw new HttpError(403, 'only_in_score', onlyInScore)
      if (when && !edits.includes('when') && task.need) throw new HttpError(403, 'not_signed', SIGN)
      if (when && onlyInScore) throw new HttpError(403, 'only_in_score', onlyInScore)
      throw new HttpError(409, 'conflict', NOT_NOW)
    }
    const sent = await press(request, { taskId, key, body }, look, async (still) => {
      await assertAgent(deps, agentId)
      return deps.editTask(
        taskId,
        {
          ...{ seen },
          ...(agentId === undefined ? {} : { assignee: agentId }),
          ...(when === undefined ? {} : { when }),
          ...(check === undefined ? {} : { check }),
        },
        still,
      )
    })
    return AppSentSchema.parse(sent)
  })
}
