import {
  EngineChangedSchema,
  HermesCopyPreviewSchema,
  HermesCopyQuerySchema,
  HermesCopyRequestSchema,
  HermesLeftResponseSchema,
  LeftInHermesSchema,
  type LeftInHermes,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { humanGuard } from '../auth/human.ts'
import { moveFromHermes } from '../domain/hermes-copy/apply.ts'
import { workAround } from '../domain/hermes-copy/around.ts'
import { copiedWork } from '../domain/hermes-copy/copied-work.ts'
import { leaveInHermes, takeBackIn } from '../domain/hermes-copy/leave.ts'
import { hermesLeft } from '../domain/hermes-copy/left-state.ts'
import { previewCopy, type CopyAround } from '../domain/hermes-copy/preview.ts'
import type { HermesSource } from '../domain/hermes-copy/types.ts'
import { isCodingRuntime } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { AgentParams, readAgentAgain, type AgentEngineDeps } from './agent-engine.ts'
import { requestIdempotency } from './idempotency.ts'
import { sessionKey } from './session.ts'

export interface HermesCopyDeps
  extends Omit<AgentEngineDeps, 'endScreen'>, Pick<CopyAround, 'hasKey' | 'codexModels'> {
  /** All the copy may know of Hermes. It has no member that writes. */
  source: HermesSource
  /** Brings the copied notes from the database into the agent's folder in Knowledge. */
  landNotes?: () => Promise<void>
}

/** The folder the agent works in, when it is one of this computer. One that can't be read is an error, never "none". */
async function folderOf(port: EnginePort, agentId: string): Promise<string | null> {
  const { cwd, backend } = await port.engines.workspaceOf(agentId)
  const here = ['', 'local'].includes(backend?.trim().toLowerCase() ?? '')
  return here && cwd !== null && !['', '.'].includes(cwd.trim()) ? cwd : null
}

/** Agents copied from Hermes, and those that are left there (contract section 26). None of it writes to Hermes. */
export function registerHermesCopyRoutes(app: FastifyInstance, deps: HermesCopyDeps): void {
  const { db, ingest, port, policy, workspaceBase, source, hasKey, codexModels } = deps
  const clock = deps.clock ?? Date.now
  // The body of a move can hold the password, a mistyped one too: no receipt may confirm a guess at it.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }

  // The agent's texts, notes, skills and jobs: not for any program of this computer.
  app.get(
    '/api/agents/:agentId/hermes-copy',
    { preHandler: humanGuard(app.pairing) },
    async (request) => {
      const { agentId } = AgentParams.parse(request.params)
      const { to, part } = HermesCopyQuerySchema.parse(request.query)
      // The move takes them from the same place; otherwise its digest would be another one.
      const work = workAround(db.sqlite, agentId, new Date(clock()).toISOString())
      const around = { hasKey, codexModels, ...work }
      return HermesCopyPreviewSchema.parse(
        await previewCopy(source, db.sqlite, agentId, to, around, part),
      )
    },
  )

  app.post('/api/agents/:agentId/hermes-copy', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const body = HermesCopyRequestSchema.parse(request.body)
    if (!isCodingRuntime(body.to) && body.model === null)
      throw new HttpError(422, 'model_missing', 'Choose a model for this agent.')
    const { changed } = await moveFromHermes(
      {
        ...{ db, ingest, source, hasKey, codexModels, policy, workspaceBase, clock },
        work: copiedWork,
        folderOf: (id) => folderOf(port, id),
        async confirm(password) {
          const security = deps.security()
          if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
          await security.verify(password, sessionKey(request.headers.cookie))
        },
      },
      agentId,
      body,
    )
    app.code?.git.begin(`agent:${agentId}`)
    await deps.landNotes?.()
    await readAgentAgain(deps, agentId)
    return EngineChangedSchema.parse(changed)
  })

  app.put('/api/agents/:agentId/left-in-hermes', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    let left: LeftInHermes | undefined
    await ingest.submit({
      source: 'agent-engine',
      identity: `leave:${agentId}:${randomUUID()}`,
      apply({ sqlite, now }) {
        const done = leaveInHermes(sqlite, agentId, now)
        left = done.left
        return done.drafts
      },
    })
    return LeftInHermesSchema.parse(left)
  })

  app.delete('/api/agents/:agentId/left-in-hermes', mutation, async (request, reply) => {
    const { agentId } = AgentParams.parse(request.params)
    await ingest.submit({
      source: 'agent-engine',
      identity: `take-back:${agentId}:${randomUUID()}`,
      apply: ({ sqlite, now }) => takeBackIn(sqlite, agentId, now).drafts,
    })
    await readAgentAgain(deps, agentId)
    return reply.code(204).send()
  })

  app.get('/api/settings/hermes-left', async () =>
    HermesLeftResponseSchema.parse(await hermesLeft(db, source)),
  )
}
