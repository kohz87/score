import { GoalCommandsSchema, LongCommandAddSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import {
  addGoalCommand,
  goalCommandsOf,
  removeGoalCommand,
} from '../runtimes/coding/long-work/goal-list.ts'
import { requestIdempotency } from './idempotency.ts'
import { confirmer } from './long-work-settings.ts'

const Params = z.object({ agentId: z.string().min(1).max(64) })
const Named = Params.extend({ commandId: z.string().min(1).max(64) })

/** What Score itself may run for "Done when" of a goal (contract §8, decision 245): the only routes that change it. */
export function registerGoalCommandRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    security: Pick<SecurityPassword, 'verify'> | undefined
    clock?: (() => number) | undefined
  },
): void {
  const { db, security, clock = Date.now } = deps
  const confirm = confirmer(security)
  const paired = { preHandler: humanGuard(app.pairing) }
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  const view = (agentId: string) =>
    GoalCommandsSchema.parse(db.read((sqlite) => goalCommandsOf(sqlite, agentId)))
  const now = () => new Date(clock()).toISOString()

  app.get('/api/coding-agents/:agentId/goal-commands', paired, (request) =>
    view(Params.parse(request.params).agentId),
  )
  app.post('/api/coding-agents/:agentId/goal-commands', mutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const { password, ...entry } = LongCommandAddSchema.parse(request.body)
    view(agentId)
    await confirm(request, password)
    db.tx((sqlite) => addGoalCommand(sqlite, agentId, entry, now()))
    return view(agentId)
  })
  app.delete('/api/coding-agents/:agentId/goal-commands/:commandId', paired, (request) => {
    const { agentId, commandId } = Named.parse(request.params)
    db.tx((sqlite) => removeGoalCommand(sqlite, agentId, commandId, now()))
    return view(agentId)
  })
}
