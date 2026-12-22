import {
  PatchSkillSchema,
  SkillHubResponseSchema,
  SkillNameSchema,
  SkillsResponseSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { setSkillFor, skillItemsOf } from '../domain/skills/store.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HubQuerySchema, InstallSkillSchema } from '../hermes/index.ts'
import { AgentParams, type AgentTabSupport } from './agent-tab-support.ts'
import { publishSkillsOf, registerSkillRoutes, type SkillRouteDeps } from './skills.ts'

/**
 * An agent's skills, and the search of Hermes' skills hub (contract §8). `team`: where the team's skills are kept. An agent of
 * Score's own has those that are turned on for it, and nothing is ever installed for it.
 */
export function registerAgentSkillRoutes(
  app: FastifyInstance,
  port: EnginePort,
  { mutation, announce }: AgentTabSupport,
  team?: SkillRouteDeps,
): void {
  if (team) registerSkillRoutes(app, team)
  const isScoreAgent = (agentId: string) =>
    team !== undefined && getScoreAgent(team.db.sqlite, agentId) !== null
  /** Null: not an agent of Score's own. */
  async function turn(agentId: string, name: string, on: boolean) {
    if (!team || !isScoreAgent(agentId)) return null
    const now = new Date((team.clock ?? Date.now)()).toISOString()
    const items = team.db.tx((sqlite) => {
      setSkillFor(sqlite, agentId, name, on, now)
      return skillItemsOf(sqlite, agentId)
    })
    await publishSkillsOf(team, [agentId])
    return items
  }

  app.get('/api/agents/:agentId/skills', async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const items =
      team && isScoreAgent(agentId)
        ? skillItemsOf(team.db.sqlite, agentId)
        : await port.listSkills(agentId)
    return SkillsResponseSchema.parse({ items })
  })
  app.post('/api/agents/:agentId/skills', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const { name } = InstallSkillSchema.parse(request.body)
    const turned = await turn(agentId, name, true)
    if (turned) return SkillsResponseSchema.parse({ items: turned })
    const items = await port.installSkill(agentId, name)
    await announce(agentId)
    return SkillsResponseSchema.parse({ items })
  })
  app.patch('/api/agents/:agentId/skills/:name', mutation, async (request) => {
    const { agentId, name } = AgentParams.extend({ name: SkillNameSchema }).parse(request.params)
    const { enabled } = PatchSkillSchema.parse(request.body)
    const turned = await turn(agentId, name, enabled)
    if (turned) return turned.find((item) => item.name === name)
    const item = await port.setSkillEnabled(agentId, name, enabled)
    await announce(agentId)
    return item
  })
  app.get('/api/skills/hub', async (request) => {
    const { q } = z.object({ q: HubQuerySchema.default('') }).parse(request.query)
    return SkillHubResponseSchema.parse({ items: await port.searchSkillHub(q) })
  })
}
