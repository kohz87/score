import {
  AgentIdSchema,
  AppAgentModelsSchema,
  AppAgentsActedSchema,
  AppAgentsSettingsSchema,
  AppModelRequestSchema,
  AppPauseRequestSchema,
  AppResumeRequestSchema,
  type AgentSummary,
  type AppAgentsActed,
  type AppAgentsSettings,
  type PhoneAct,
} from '@score/contract'
import type { FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { agentPausedAt } from '../../domain/agent-lifecycle.ts'
import { nameOf } from '../../domain/plain-names.ts'
import { getScoreAgent } from '../../domain/score-agents/store.ts'
import { readProjectedTask } from '../../domain/tasks.ts'
import { teamPausedAt } from '../../domain/team-pause.ts'
import { isCodingRuntime, runtimeOfAgent } from '../../engines/engine-of.ts'
import { engineLabel } from '../../engines/labels.ts'
import { HttpError } from '../../errors.ts'
import type { PauseGuard } from '../../http/pause-guard.ts'
import type { TeamLeft } from '../../http/team-pause.ts'
import { noteAct } from '../acts.ts'
import { agentsYesSigned, type AgentsYes } from '../proofs.ts'
import { asked, phoneIn, stillAllowed, type AppApiDeps, type Part } from './context.ts'

// Settings › Agents on a phone (decision 235): Pause, Resume and another model, and nothing else of an agent. A Pause makes things
// calmer and needs only the link. A Resume ends a stop that a person made, and a model can cost more or read the chats of another
// provider, so both need the finger. Each names what the phone showed: of what moved on since nothing is done.

const ParamsSchema = z.object({ agentId: AgentIdSchema.max(64) })
const CHANGED = 'This changed since you read it, so nothing was done. Read it again.'
const changed = () => new HttpError(409, 'changed', CHANGED)

export function settingsOf(
  sqlite: DatabaseSync,
  agents: readonly AgentSummary[],
): AppAgentsSettings {
  return AppAgentsSettingsSchema.parse({
    everyonePausedAt: teamPausedAt(sqlite),
    items: agents.map(({ id, name, role, style, model }) => {
      const own = getScoreAgent(sqlite, id)
      const runtime = runtimeOfAgent(sqlite, id)
      const program = engineLabel(runtime)
      // "Codex default" says only that nobody chose one.
      const named = model?.label || model?.id
      const label = named === `${program} default` ? undefined : named
      return {
        ...{ id, name, role, color: style.color, shape: style.shape },
        pausedAt: agentPausedAt(sqlite, id),
        runsOn: own
          ? (label ?? own.model.model)
          : isCodingRuntime(runtime)
            ? `${program}, ${label ?? 'its own model'}`
            : [program, label].filter(Boolean).join(', '),
        ...{ model: own?.model ?? null, changedAt: own?.updatedAt ?? null },
      }
    }),
  })
}

/** Whose tasks they are, for the line that says what didn't follow. */
export function leftOf(sqlite: DatabaseSync, { briefs, tasks }: TeamLeft): AppAgentsActed['left'] {
  const left = new Map<string | null, Set<string>>()
  const add = (id: string) => {
    const agentId = readProjectedTask(sqlite, id)?.assignee ?? null
    left.set(agentId, (left.get(agentId) ?? new Set()).add(id))
  }
  tasks.forEach(add)
  const runs: AppAgentsActed['left'] = []
  for (const id of briefs) {
    const held = sqlite.prepare('SELECT task_id FROM brief_paused_tasks WHERE brief_id = ?').all(id)
    held.forEach((row) => add(String(row['task_id'])))
    const title = sqlite.prepare('SELECT title FROM briefs WHERE id = ?').get(id)?.['title']
    if (!held.length) runs.push({ agentId: null, name: `“${String(title ?? 'A run')}”`, tasks: 0 })
  }
  return [
    ...[...left].map(([agentId, ids]) => ({
      ...{ agentId, tasks: ids.size },
      name: agentId === null ? 'Nobody’s' : nameOf(sqlite, agentId),
    })),
    ...runs,
  ]
}

export const agentRoutes: Part = (app, deps: AppApiDeps) => {
  const { db } = deps
  const now = async () => {
    const agents = await deps.agents()
    return db.read((sqlite) => settingsOf(sqlite, agents))
  }
  const acted = async (left: TeamLeft) =>
    AppAgentsActedSchema.parse({
      agents: await now(),
      left: db.read((sqlite) => leftOf(sqlite, left)),
    })
  /** One that the phone's list has. */
  async function agentIn(request: FastifyRequest): Promise<string> {
    const { agentId } = asked(ParamsSchema, request.params)
    if (!(await deps.agents()).some(({ id }) => id === agentId))
      throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    return agentId
  }
  /** Asked in the transaction that writes; the act stands in the log in the same one. */
  function guard(
    request: FastifyRequest,
    isAsSeen: (sqlite: DatabaseSync) => boolean,
    act: PhoneAct['act'],
    { agentId = null, detail = null }: { agentId?: string | null; detail?: string | null } = {},
  ): PauseGuard {
    const still = stillAllowed(request)
    return {
      still(sqlite) {
        still(sqlite)
        if (!isAsSeen(sqlite)) throw changed()
      },
      done: (sqlite, at) =>
        noteAct(
          sqlite,
          still(sqlite),
          { act, detail, agent: agentId === null ? null : { id: agentId, name: nameOf(sqlite, agentId) } }, // prettier-ignore
          at,
        ),
    }
  }
  /** The finger was on it, for this phone and exactly this. */
  function assertSigned(request: FastifyRequest, yes: AgentsYes, signature: string): void {
    const { id, approvalKey } = phoneIn(request)
    if (!approvalKey || !agentsYesSigned(approvalKey, id, yes, signature))
      throw new HttpError(403, 'not_signed', 'Score couldn’t check your fingerprint, so nothing was changed.') // prettier-ignore
  }

  app.get('/settings/agents', now)

  app.post('/settings/pause-all', async (request) => {
    const { seen } = asked(AppPauseRequestSchema, request.body)
    // Paused already as seen: the tasks that couldn't be held are tried again.
    return acted(await deps.pauseAll.pause(guard(request, (sqlite) => teamPausedAt(sqlite) === seen, 'pause_all'))) // prettier-ignore
  })
  app.post('/settings/resume-all', async (request) => {
    const { seen, signature } = asked(AppResumeRequestSchema, request.body)
    assertSigned(request, { act: 'resume_all', seen }, signature)
    return acted(await deps.pauseAll.resume(guard(request, (sqlite) => teamPausedAt(sqlite) === seen, 'resume_all'))) // prettier-ignore
  })
  app.post('/settings/agents/:agentId/pause', async (request) => {
    const { seen } = asked(AppPauseRequestSchema, request.body)
    const agentId = await agentIn(request)
    const as = guard(request, (sqlite) => agentPausedAt(sqlite, agentId) === seen, 'pause', { agentId }) // prettier-ignore
    return acted({ briefs: [], tasks: (await deps.pauseAgent.pause(agentId, as)).failed })
  })
  app.post('/settings/agents/:agentId/resume', async (request) => {
    const { seen, signature } = asked(AppResumeRequestSchema, request.body)
    const agentId = await agentIn(request)
    assertSigned(request, { act: 'resume', agentId, seen }, signature)
    const as = guard(request, (sqlite) => agentPausedAt(sqlite, agentId) === seen, 'resume', { agentId }) // prettier-ignore
    return acted({ briefs: [], tasks: (await deps.pauseAgent.resume(agentId, as)).failed })
  })

  app.get('/settings/agents/:agentId/models', async (request) =>
    AppAgentModelsSchema.parse(await deps.modelsFor.list(await agentIn(request))),
  )
  app.post('/settings/agents/:agentId/model', async (request) => {
    const { from, seen, to, signature } = asked(AppModelRequestSchema, request.body)
    const agentId = await agentIn(request)
    assertSigned(request, { act: 'model', agentId, seen, from, to }, signature)
    await deps.modelsFor.assertOffered(to)
    const isAsSeen = (sqlite: DatabaseSync) => {
      const agent = getScoreAgent(sqlite, agentId)
      return (
        agent !== null &&
        agent.updatedAt === seen &&
        agent.model.providerId === from.providerId &&
        agent.model.model === from.model
      )
    }
    const said = ({ providerId, model }: typeof to) => `${model} (${providerId})`
    const detail = `from ${said(from)} to ${said(to)}`
    await deps.changeModel(agentId, to, guard(request, isAsSeen, 'model', { agentId, detail }))
    return acted({ briefs: [], tasks: [] })
  })
}
