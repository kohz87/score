import {
  AgentChannelsResponseSchema,
  AgentTodosSchema,
  ModelSettingsSchema,
  ModelSettingsUpdateSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { ScoreDb } from '../db/index.ts'
import { resolveAlias } from '../domain/model-aliases.ts'
import type { EnginePort } from '../engines/registry.ts'
import { PatchToolSchema, SetModelSchema, ToolIdSchema } from '../hermes/index.ts'
import type { Ingest } from '../hub/ingest.ts'
import type { KnowledgeVault } from '../knowledge/vault.ts'
import { registerAgentMemoryRoutes } from './agent-memory.ts'
import { registerAgentSkillRoutes } from './agent-skills.ts'
import { AgentParams, agentTabSupport } from './agent-tab-support.ts'

// Team tabs (contract §8): model, skills, memory, tools. Every mutation goes through the adapter, then the
// agent's projection is refreshed from the same readers and announced as `agent.updated`.
export function registerAgentTabRoutes(
  app: FastifyInstance,
  port: EnginePort,
  ingest?: Ingest,
  db?: ScoreDb,
  clock = Date.now,
  /** Where the notes of agents are; undefined while Knowledge is off. */
  knowledge?: KnowledgeVault,
): void {
  const support = agentTabSupport(app, port, ingest, db, clock)
  const { mutation, announce } = support

  app.put('/api/agents/:agentId/model', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const req = SetModelSchema.parse(request.body)
    // A short name that is one of this agent's aliases means the model (and provider) it stands for.
    const alias = req.provider ? null : await resolveAlias(port, agentId, req.model)
    await port.setAgentModel(
      agentId,
      alias ? { model: alias.model, ...(alias.provider ? { provider: alias.provider } : {}) } : req,
    )
    return announce(agentId)
  })
  app.get('/api/agents/:agentId/model-settings', async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    return ModelSettingsSchema.parse(await port.readModelSettings(agentId))
  })
  // Answers with the settings as written; the agent card's fallback text is updated by the agent directory.
  app.put('/api/agents/:agentId/model-settings', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const update = ModelSettingsUpdateSchema.parse(request.body)
    return ModelSettingsSchema.parse(await port.updateModelSettings(agentId, update))
  })

  registerAgentSkillRoutes(app, port, support, db && ingest && { db, ingest, clock })

  app.get('/api/agents/:agentId/channels', async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    return AgentChannelsResponseSchema.parse(await port.listAgentChannels(agentId))
  })

  // The agent's Hermes todo list, read-only; `null` when it has none.
  app.get('/api/agents/:agentId/todos', async (request, reply) => {
    const { agentId } = AgentParams.parse(request.params)
    const todos = AgentTodosSchema.parse(await port.readAgentTodos(agentId))
    if (todos === null) return reply.type('application/json; charset=utf-8').send('null')
    return todos
  })

  registerAgentMemoryRoutes(app, port, support, knowledge)

  app.patch('/api/agents/:agentId/tools/:toolId', mutation, async (request) => {
    const { agentId, toolId } = AgentParams.extend({ toolId: ToolIdSchema }).parse(request.params)
    const { enabled } = PatchToolSchema.parse(request.body)
    const tool = await port.setToolEnabled(agentId, toolId, enabled)
    await announce(agentId)
    return tool
  })
}
