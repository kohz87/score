import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import {
  CodingAgentCreateSchema,
  CODING_EFFORTS,
  CodingAgentPatchSchema,
  CodingAgentSchema,
  CodingAgentsResponseSchema,
  CodingBackendSchema,
  CodingModelsResponseSchema,
  isPersonalRuntime,
  isPhone,
  LongWorkOutputSchema,
  LongWorkResponseSchema,
  PastAgentsSchema,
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
import { closeAgentApprovals } from '../domain/approval-runs.ts'
import { reconcileAgents } from '../domain/agents.ts'
import { HttpError } from '../errors.ts'
import { isIdTaken } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import { driverFor } from '../runtimes/coding/drivers.ts'
import { instructionsEtag } from '../runtimes/coding/instructions.ts'
import { forgetPastAgentsNews, pastAgentsNews, removeFromTeam } from '../runtimes/coding/removal.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import {
  codingScreen,
  getCodingAgent,
  insertCodingAgent,
  updateCodingAgent,
} from '../runtimes/coding/store.ts'
import { makeAgentWorkspace } from '../workspace/base.ts'
import { noteNewFolder } from '../workspace/made-folders.ts'
import { expandHome, checkRoot } from '../workspace/policy.ts'
import { sessionKey } from './session.ts'

const NO_SCREENS = 'Score can’t give its agents a Linux desktop here.'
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
    /** Told after an agent is gone, with the goals that ended with it: it may have had a screen on Score's engine. */
    onRemoved?: (agentId: string, goals: string[]) => void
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
    if (!requested) {
      const made = (folder: string) => noteNewFolder(db, folder, new Date(clock()).toISOString())
      return makeAgentWorkspace(deps.workspaceBase(), id, coding.policy, { made })
    }
    const checked = await checkRoot(expandHome(requested.trim(), homedir()), coding.policy)
    if (!checked.ok) throw new HttpError(422, 'workspace_unavailable', checked.reason)
    return checked.real
  }

  function assertVerified(
    driver: ReturnType<typeof driverFor>,
    permission: CodingPermission,
  ): void {
    const problem = coding.locator.levelProblem(driver, permission)
    if (problem !== null) throw new HttpError(422, 'permission_unverified', problem)
  }

  app.get('/api/coding-agents', async () =>
    CodingAgentsResponseSchema.parse({
      items: await Promise.all(coding.agents().map((agent) => coding.view(agent))),
    }),
  )
  app.get('/api/past-agents', async () => PastAgentsSchema.parse({ news: db.read(pastAgentsNews) }))
  app.delete('/api/past-agents', guard, async (_request, reply) => {
    db.tx(forgetPastAgentsNews)
    return reply.code(204).send()
  })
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

  // What a long turn does (LW-2).
  app.get('/api/coding-agents/runs/:runId/work', async (request) => {
    const { runId } = z.object({ runId: z.string().min(1).max(200) }).parse(request.params)
    return LongWorkResponseSchema.parse({ work: coding.workOf(runId) })
  })
  app.get('/api/coding-agents/runs/:runId/commands/:commandId/output', async (request) => {
    const id = z.string().min(1).max(200)
    const { runId, commandId } = z.object({ runId: id, commandId: id }).parse(request.params)
    const output = coding.outputOf(runId, commandId)
    if (!output) throw new HttpError(404, 'not_found', 'There is no output of that command.')
    return LongWorkOutputSchema.parse(output)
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
    app.code?.git.begin(`agent:${body.id}`)
    const created = getCodingAgent(db.sqlite, body.id)!
    return reply.code(201).send(CodingAgentSchema.parse(await coding.view(created)))
  })

  app.patch('/api/coding-agents/:agentId', guard, async (request) => {
    const { agentId } = Params.parse(request.params)
    const body = CodingAgentPatchSchema.parse(request.body)
    const agent = getCodingAgent(db.sqlite, agentId)
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
    if (body.maySchedule !== undefined && !isPersonalRuntime(agent.runtime))
      throw new HttpError(400, 'bad_request', 'This runtime has no setting for schedules.')
    if (body.box !== undefined && !driverFor(agent.runtime).box)
      throw new HttpError(400, 'bad_request', 'This runtime has no closed box for its commands.')
    const switches = body.browser !== undefined || body.desktop !== undefined
    if ((switches || body.box !== undefined) && isPhone(request.headers['user-agent']))
      throw new HttpError(403, 'forbidden', 'You can change this on a computer.')
    const mayTurnOn = (now: { desktop: boolean }) => {
      if (!body.desktop || now.desktop) return
      const reason = coding.screens ? coding.screens.noDesktop() : NO_SCREENS
      if (reason !== null) throw new HttpError(422, 'not_ready', reason)
    }
    mayTurnOn(agent)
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
    const had = codingScreen(db.sqlite, agentId)
    const moved = db.tx((sqlite) => {
      // The agent may have changed while we awaited; never write a permission decided from a stale read.
      const current = getCodingAgent(sqlite, agentId)
      if (!current) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
      // What operates it may have been removed since: then all switches are off, and stay so (LD-21).
      mayTurnOn(current)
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
        ...(body.browser !== undefined ? { browser: body.browser } : {}),
        ...(body.desktop !== undefined ? { desktop: body.desktop } : {}),
        ...(body.box !== undefined ? { boxCommands: body.box } : {}),
      })
      const { permission = current.permission } = body
      return (
        permission !== current.permission || (workspace ?? current.workspace) !== current.workspace
      )
    })
    // Off is off, also when it is the other kind now: it doesn't wait for the turn that has it.
    if (had !== null && codingScreen(db.sqlite, agentId) !== had)
      await coding.screens?.stop(agentId)
    // What it asks was asked for the old level or folder (RT.CC-11). An answer in between counts for nothing: it is held
    // against the settings of now.
    if (moved)
      await ingest.submit({
        source: `coding:${agentId}`,
        identity: `moved:${randomUUID()}`,
        apply: ({ sqlite, now }) => closeAgentApprovals(sqlite, agentId, now),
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
    await removeFromTeam(deps, agentId)
    return reply.code(204).send()
  })
}
