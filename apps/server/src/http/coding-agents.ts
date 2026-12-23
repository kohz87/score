import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import {
  CodingAgentCreateSchema,
  CODING_EFFORTS,
  CodingAgentPatchSchema,
  CodingAgentSchema,
  AgentSummarySchema,
  CodingAgentsResponseSchema,
  CodingBackendSchema,
  CodingModelsResponseSchema,
  RequestedCodingRuntimeSchema,
  CodingRuntimesResponseSchema,
  CodingQuotaResponseSchema,
  type CodingPermission,
  advisorChoicesFor,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { lifecycleOf } from '../domain/agent-lifecycle.ts'
import { readAgent, reconcileAgents } from '../domain/agents.ts'
import { removeProfile } from '../domain/engine-change/profile-rows.ts'
import { removeAllNotes } from '../domain/score-agents/memory.ts'
import { noteRemoved } from '../domain/hermes-copy/leave.ts'
import { removeAllTicks } from '../domain/skills/store.ts'
import { syncTeamRoomMembers } from '../domain/team-room.ts'
import { HttpError } from '../errors.ts'
import { isIdTaken } from '../engines/engine-of.ts'
import { isSwitched } from '../engines/switches.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import { driverFor } from '../runtimes/coding/drivers.ts'
import { instructionsEtag } from '../runtimes/coding/instructions.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import {
  getCodingAgent,
  insertCodingAgent,
  removeCodingAgent,
  updateCodingAgent,
} from '../runtimes/coding/store.ts'
import { makeAgentWorkspace } from '../workspace/base.ts'
import { expandHome, checkRoot } from '../workspace/policy.ts'
import { sessionKey } from './session.ts'

const Params = z.object({ agentId: z.string().min(1).max(64) })

/**
 * Coding agents (PLAN 7.2): Team › Add agent › Coding agent. Reads are open to the paired browser; every change is
 * a human decision, and `full` access also needs the security password.
 */
export function registerCodingAgentRoutes(
  app: FastifyInstance,
  deps: {
    coding: CodingRuntime
    port: EnginePort
    db: ScoreDb
    ingest: Ingest
    security: SecurityPassword | undefined
    /** Where default workspaces are made, read for each new agent (workspace/base.ts). */
    workspaceBase: () => string
    /** Told after an agent is gone: it may have had a screen on Score's engine. */
    onRemoved?: (agentId: string) => void
    clock?: () => number
  },
): void {
  const { coding, port, db, ingest, security } = deps
  const clock = deps.clock ?? Date.now
  const guard = { preHandler: [humanGuard(app.pairing)] }

  async function requirePassword(
    request: { headers: { cookie?: string | undefined } },
    password: string | undefined,
  ): Promise<void> {
    if (!security) throw new HttpError(501, 'unsupported', 'Full access isn’t available here.')
    await security.verify(password, sessionKey(request.headers.cookie))
  }

  async function publish(agentId: string): Promise<void> {
    const details = (await coding.details()).filter((detail) => detail.id === agentId)
    if (details.length) await reconcileAgents(ingest, details)
  }

  async function workspaceFor(id: string, requested: string | undefined): Promise<string> {
    if (!requested) return makeAgentWorkspace(deps.workspaceBase(), id, coding.policy)
    const checked = await checkRoot(expandHome(requested.trim(), homedir()), coding.policy)
    if (!checked.ok) throw new HttpError(422, 'workspace_unavailable', checked.reason)
    return checked.real
  }

  function assertVerified(
    driver: ReturnType<typeof driverFor>,
    permission: CodingPermission,
  ): void {
    if (!coding.locator.verifiedPermissions(driver).includes(permission))
      throw new HttpError(
        422,
        'permission_unverified',
        `${driver.label} is not verified for ${permission} access yet.`,
      )
  }

  app.get('/api/coding-agents', async () =>
    CodingAgentsResponseSchema.parse({
      items: await Promise.all(coding.agents().map((agent) => coding.view(agent))),
    }),
  )
  app.get('/api/coding-agents/backend', async () => CodingBackendSchema.parse(coding.backend()))
  app.post('/api/coding-agents/backend/check', guard, async () =>
    CodingBackendSchema.parse(await coding.checkBackend()),
  )
  app.get('/api/coding-agents/runtimes', async () =>
    CodingRuntimesResponseSchema.parse({ items: await coding.locator.info() }),
  )

  app.get('/api/coding-agents/runtimes/:runtime/models', async (request) => {
    const { runtime } = z.object({ runtime: RequestedCodingRuntimeSchema }).parse(request.params)
    const { fresh } = z.object({ fresh: z.enum(['1']).optional() }).parse(request.query)
    return CodingModelsResponseSchema.parse(await coding.models(runtime, fresh === '1'))
  })

  app.get('/api/coding-agents/runtimes/:runtime/quota', async (request) => {
    const { runtime } = z.object({ runtime: RequestedCodingRuntimeSchema }).parse(request.params)
    return CodingQuotaResponseSchema.parse({ quota: await coding.quotaOfRuntime(runtime) })
  })
  app.get('/api/coding-agents/:id/quota', async (request) => {
    const { id } = z.object({ id: z.string().min(1).max(100) }).parse(request.params)
    const agent = getCodingAgent(db.sqlite, id)
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
    return CodingQuotaResponseSchema.parse({ quota: await coding.quotaOf(agent) })
  })

  app.post('/api/coding-agents', guard, async (request, reply) => {
    const body = CodingAgentCreateSchema.parse(request.body)
    const driver = driverFor(body.runtime)
    const taken =
      isIdTaken(db.sqlite, body.id) ||
      lifecycleOf(db.sqlite, body.id) !== null ||
      (await port.engines.listAgents()).some((agent) => agent.id === body.id)
    if (taken || body.id === 'default')
      throw new HttpError(409, 'conflict', 'An agent with this ID already exists.')
    const cli = await coding.locator.detect(driver)
    if (cli.state === 'not_supported' || cli.state === 'not_installed')
      throw new HttpError(422, 'cli_not_installed', cli.message ?? 'The CLI isn’t available.')
    if (driver.requiresReadAck(body.permission) && body.acknowledgeReads !== true)
      throw new HttpError(
        400,
        'acknowledgement_required',
        `A ${driver.label} agent can read every file your user can including secrets outside its workspace. Confirm that to add it.`,
      )
    assertVerified(driver, body.permission)
    if (body.permission === 'full') await requirePassword(request, body.password)
    const workspace = await workspaceFor(body.id, body.workspace)
    const createdAt = new Date(clock()).toISOString()
    db.tx((sqlite) => {
      // Another agent may have taken the id while this request waited. A removed Hermes one's row counts too: it would mark
      // this agent Removed, and its turns would wait forever.
      if (isIdTaken(sqlite, body.id) || lifecycleOf(sqlite, body.id))
        throw new HttpError(409, 'conflict', 'An agent with this ID already exists.')
      insertCodingAgent(sqlite, {
        id: body.id,
        name: body.name,
        role: body.role,
        instructions: body.instructions,
        runtime: body.runtime,
        workspace,
        permission: body.permission,
        model: body.model ?? null,
        style: body.style,
        ...(body.quotaFloorPercent !== undefined
          ? { quotaFloorPercent: body.quotaFloorPercent }
          : {}),
        createdAt,
      })
    })
    await publish(body.id)
    const created = getCodingAgent(db.sqlite, body.id)!
    return reply.code(201).send(CodingAgentSchema.parse(await coding.view(created)))
  })

  app.patch('/api/coding-agents/:agentId', guard, async (request) => {
    const { agentId } = Params.parse(request.params)
    const body = CodingAgentPatchSchema.parse(request.body)
    const agent = getCodingAgent(db.sqlite, agentId)
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
    if (body.maySchedule !== undefined && !isSwitched(agent.runtime))
      throw new HttpError(400, 'bad_request', 'This runtime has no setting for schedules.')
    if (body.effort) {
      const allowed = CODING_EFFORTS[agent.runtime]
      if (!allowed) throw new HttpError(400, 'bad_request', 'This runtime has no effort setting.')
      if (!allowed.includes(body.effort))
        throw new HttpError(400, 'bad_request', `Effort must be one of: ${allowed.join(', ')}.`)
    }
    // 3.14.1 (owner): the agent's own advisor, Claude Code only and above its model. A model change that leaves the advisor
    // at or below the new model turns the advisor off rather than refusing the model.
    const nextModel = body.model !== undefined ? body.model : agent.model
    if (body.advisorModel) {
      if (agent.runtime !== 'claude-code')
        throw new HttpError(400, 'bad_request', 'Only Claude Code agents can have an advisor.')
      if (!advisorChoicesFor(nextModel).includes(body.advisorModel))
        throw new HttpError(
          400,
          'bad_request',
          `The advisor has to be a stronger model than ${nextModel ?? 'the default'}.`,
        )
    }
    const advisorCleared =
      body.advisorModel === undefined &&
      agent.advisorModel !== null &&
      !advisorChoicesFor(nextModel).includes(agent.advisorModel)
    if (body.permission && body.permission !== agent.permission)
      assertVerified(driverFor(agent.runtime), body.permission)
    // Raising the access level is the sensitive change; lowering it never needs the password. The password is
    // verified here, outside the transaction (it's slow); the transition that is committed is judged again inside it.
    const order: CodingPermission[] = ['read-only', 'workspace-write', 'full']
    const raising =
      body.permission === 'full' && order.indexOf(body.permission) > order.indexOf(agent.permission)
    if (raising) await requirePassword(request, body.password)
    const workspace = body.workspace ? await workspaceFor(agentId, body.workspace) : undefined
    db.tx((sqlite) => {
      // The agent may have changed while we awaited; never write a permission decided from a stale read.
      const current = getCodingAgent(sqlite, agentId)
      if (!current) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
      if (body.permission === 'full' && current.permission !== 'full' && !raising)
        throw new HttpError(
          409,
          'conflict',
          'This agent changed while you were editing it. Reload and confirm with your password to give it full access.',
        )
      // The instructions text is an etag-checked edit (like SOUL.md): a stale base changes nothing in this request.
      if (
        body.instructions !== undefined &&
        body.instructionsEtag !== instructionsEtag(current.instructions)
      )
        throw new HttpError(
          409,
          'conflict',
          'These instructions were changed somewhere else. Reload to see the newest version.',
          { etag: instructionsEtag(current.instructions), instructions: current.instructions },
        )
      updateCodingAgent(sqlite, agentId, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.role !== undefined ? { role: body.role } : {}),
        ...(body.instructions !== undefined ? { instructions: body.instructions } : {}),
        ...(body.permission !== undefined ? { permission: body.permission } : {}),
        ...(body.model !== undefined ? { model: body.model } : {}),
        ...(body.effort !== undefined ? { effort: body.effort } : {}),
        ...(body.advisorModel !== undefined ? { advisorModel: body.advisorModel } : {}),
        ...(advisorCleared ? { advisorModel: null } : {}),
        ...(workspace !== undefined ? { workspace } : {}),
        ...(body.quotaFloorPercent !== undefined
          ? { quotaFloorPercent: body.quotaFloorPercent }
          : {}),
        ...(body.maySchedule !== undefined ? { maySchedule: body.maySchedule } : {}),
      })
    })
    await publish(agentId)
    return CodingAgentSchema.parse(await coding.view(getCodingAgent(db.sqlite, agentId)!))
  })

  // The deliberate way out of a held group Score can't attribute (fix batch X). Never signals anything.
  app.post('/api/coding-agents/:agentId/release', guard, async (request) => {
    const { agentId } = Params.parse(request.params)
    z.object({})
      .strict()
      .parse(request.body ?? {})
    if (!getCodingAgent(db.sqlite, agentId))
      throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
    // The paired browser is named by the hash of its session, never the secret.
    coding.release(agentId, sessionKey(request.headers.cookie).slice(0, 16))
    await publish(agentId)
    return CodingAgentSchema.parse(await coding.view(getCodingAgent(db.sqlite, agentId)!))
  })

  app.delete('/api/coding-agents/:agentId', guard, async (request, reply) => {
    const { agentId } = Params.parse(request.params)
    if (!getCodingAgent(db.sqlite, agentId))
      throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
    // Not while any of its runs is unresolved: running or queued, not proven ended, a launch that isn't settled, or a
    // held group. Its launches keep their routing until then (7.7b §2).
    if (coding.hasUnresolvedRuns(agentId))
      throw new HttpError(
        409,
        'agent_busy',
        'This agent still has work Score can’t call finished. Stop it and wait until it has ended first.',
      )
    db.tx((sqlite) => {
      const now = new Date(clock()).toISOString()
      noteRemoved(sqlite, agentId, now)
      removeCodingAgent(sqlite, agentId, now)
      removeProfile(sqlite, agentId, now)
      // Of the time when it was a Score agent.
      removeAllNotes(sqlite, agentId)
      removeAllTicks(sqlite, agentId)
    })
    deps.onRemoved?.(agentId)
    // Gone from Team and Reports (their lists read the projection); browsers hear it as a removed agent.
    await ingest.submit({
      source: `coding:${agentId}`,
      identity: `removed:${agentId}:${randomUUID()}`,
      apply({ sqlite, now }) {
        const previous = readAgent(sqlite, agentId)
        sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(agentId)
        return previous
          ? [
              {
                type: 'agent.updated' as const,
                data: AgentSummarySchema.parse({
                  ...previous,
                  served: false,
                  status: 'offline',
                  lifecycle: { state: 'removed', incarnationId: randomUUID(), operationId: null },
                }),
              },
              ...syncTeamRoomMembers(sqlite, now, [agentId]),
            ]
          : []
      },
    })
    return reply.code(204).send()
  })
}
