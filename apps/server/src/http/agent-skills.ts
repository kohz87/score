import {
  PatchSkillSchema,
  SkillHubResponseSchema,
  SkillNameSchema,
  SkillsResponseSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { EnginePort } from '../engines/registry.ts'
import { HubQuerySchema, InstallSkillSchema } from '../hermes/index.ts'
import { AgentParams, type AgentTabSupport } from './agent-tab-support.ts'

/** An agent's skills, and the search of Hermes' skills hub (contract §8). */
export function registerAgentSkillRoutes(
  app: FastifyInstance,
  port: EnginePort,
  { mutation, announce }: AgentTabSupport,
): void {
  app.get('/api/agents/:agentId/skills', async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    return SkillsResponseSchema.parse({ items: await port.listSkills(agentId) })
  })
  app.post('/api/agents/:agentId/skills', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const { name } = InstallSkillSchema.parse(request.body)
    const items = await port.installSkill(agentId, name)
    await announce(agentId)
    return SkillsResponseSchema.parse({ items })
  })
  app.patch('/api/agents/:agentId/skills/:name', mutation, async (request) => {
    const { agentId, name } = AgentParams.extend({ name: SkillNameSchema }).parse(request.params)
    const { enabled } = PatchSkillSchema.parse(request.body)
    const item = await port.setSkillEnabled(agentId, name, enabled)
    await announce(agentId)
    return item
  })
  app.get('/api/skills/hub', async (request) => {
    const { q } = z.object({ q: HubQuerySchema.default('') }).parse(request.query)
    return SkillHubResponseSchema.parse({ items: await port.searchSkillHub(q) })
  })
}
