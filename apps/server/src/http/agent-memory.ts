import {
  AddMemorySchema,
  MemoryIdSchema,
  MemoryPageSchema,
  MemoryQuerySchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { EnginePort } from '../engines/registry.ts'
import { AgentParams, type AgentTabSupport } from './agent-tab-support.ts'

/** What an agent remembers (contract §8). */
export function registerAgentMemoryRoutes(
  app: FastifyInstance,
  port: EnginePort,
  { mutation, announce }: AgentTabSupport,
): void {
  app.get('/api/agents/:agentId/memory', async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    return MemoryPageSchema.parse(
      await port.listMemory(agentId, MemoryQuerySchema.parse(request.query)),
    )
  })
  app.post('/api/agents/:agentId/memory', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const { text } = AddMemorySchema.parse(request.body)
    const item = await port.addMemory(agentId, text)
    await announce(agentId)
    return item
  })
  app.delete('/api/agents/:agentId/memory/:id', mutation, async (request) => {
    const { agentId, id } = AgentParams.extend({ id: MemoryIdSchema }).parse(request.params)
    await port.deleteMemory(agentId, id)
    await announce(agentId)
    return { id }
  })
}
