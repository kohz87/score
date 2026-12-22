import {
  EngineChangedSchema,
  EngineChangePreviewSchema,
  PutEngineRequestSchema,
  type EngineChanged,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { reconcileAgents } from '../domain/agents.ts'
import { changeEngine, folderAfter } from '../domain/engine-change/apply.ts'
import {
  changeableFrom,
  changeableTo,
  previewEngineChange,
} from '../domain/engine-change/preview.ts'
import { isCodingRuntime } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { makeAgentWorkspace } from '../workspace/base.ts'
import { checkRoot, type RootPolicy } from '../workspace/policy.ts'
import { requestIdempotency } from './idempotency.ts'
import { sessionKey } from './session.ts'

const Params = z.object({ agentId: z.string().min(1).max(64) })
const Query = z.object({ to: EngineChangePreviewSchema.shape.to })

/** Changing an agent between Codex and Score (contract section 24). */
export function registerAgentEngineRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    port: EnginePort
    clock?: (() => number) | undefined
    /** Asked when a request comes: the server makes it after these routes. */
    security: () => Pick<SecurityPassword, 'verify'> | undefined
    policy: RootPolicy
    workspaceBase: () => string
  },
): void {
  const { db, ingest, port, policy } = deps
  // Its body can hold the password, a mistyped one too: no receipt may confirm a guess at it.
  const receipts = requestIdempotency(db, deps.clock ?? Date.now, undefined, { secretBody: true })
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }

  app.get('/api/agents/:agentId/engine', async (request) => {
    const { agentId } = Params.parse(request.params)
    const to = changeableTo(Query.parse(request.query).to)
    return db.read((sqlite) => previewEngineChange(sqlite, agentId, to))
  })

  app.put('/api/agents/:agentId/engine', mutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const body = PutEngineRequestSchema.parse(request.body)
    const { model, password, instructionsDigest } = body
    const to = changeableTo(body.engine)
    db.read((sqlite) => changeableFrom(sqlite, agentId, to))
    // A coding program runs commands as the person's own account.
    if (isCodingRuntime(to)) {
      if (instructionsDigest === undefined)
        throw new HttpError(400, 'bad_request', 'Read what Codex would get first, then change it.')
      const security = deps.security()
      if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
      await security.verify(password, sessionKey(request.headers.cookie))
    } else if (!model) throw new HttpError(422, 'model_missing', 'Choose a model for this agent.')

    const stored = db.read((sqlite) => folderAfter(sqlite, agentId, to))
    let real: string | null = null
    if (stored !== null) {
      const checked = await checkRoot(stored, policy)
      if (!checked.ok) throw new HttpError(422, 'workspace_unavailable', checked.reason)
      real = checked.real
    } else if (isCodingRuntime(to))
      real = await makeAgentWorkspace(deps.workspaceBase(), agentId, policy, { mode: 0o700 })

    let changed: EngineChanged | undefined
    await ingest.submit({
      source: 'agent-engine',
      identity: `change:${agentId}:${randomUUID()}`,
      apply({ sqlite, now }) {
        const folder = { stored, real }
        const done = changeEngine(sqlite, { agentId, to, model, folder, instructionsDigest }, now)
        changed = done.changed
        return done.drafts
      },
    })
    // The change is made: a list that can't be read now is read again by the next page.
    const details = await port.engines.listAgentDetails().catch(() => [])
    await reconcileAgents(
      ingest,
      details.filter((detail) => detail.id === agentId),
    )
    return EngineChangedSchema.parse(changed)
  })
}
