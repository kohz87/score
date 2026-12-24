import {
  AddMemorySchema,
  AgentMemorySchema,
  MemoryAddRequestSchema,
  MemoryAddResponseSchema,
  MemoryAnswerRequestSchema,
  MemoryIdSchema,
  MemoryPageSchema,
  MemoryQuerySchema,
  MemoryWaitingSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import { capabilitiesOf, isRemovedAgent, memoryKeptBy } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { PersonMemory } from '../knowledge/memory/agent-memory.ts'
import { noSuchAgent } from '../knowledge/memory/places.ts'
import type { KnowledgeVault } from '../knowledge/vault.ts'
import { AgentParams, type AgentTabSupport } from './agent-tab-support.ts'

/**
 * What an agent remembers. Score's own agents and coding agents: a folder of notes in Knowledge (contract §12, Memory).
 * Hermes keeps the memory of its agents itself (contract §8); its engine is asked.
 */
export function registerAgentMemoryRoutes(
  app: FastifyInstance,
  port: EnginePort,
  { mutation, announce, db }: AgentTabSupport,
  vault: KnowledgeVault | undefined,
): void {
  const guard = { preHandler: humanGuard(app.pairing) }
  const inKnowledge = (agentId: string) =>
    db?.read((sqlite) => capabilitiesOf(sqlite, agentId)?.ownProviders) === true
  /** Hermes' list, which Score's agents don't have. */
  const hermesAgent = (params: unknown): string => {
    const { agentId } = AgentParams.parse(params)
    if (inKnowledge(agentId))
      throw new HttpError(409, 'unsupported', 'What this agent remembers is in Knowledge.')
    return agentId
  }

  app.get('/api/agents/:agentId/memory', guard, async (request) => {
    const query = MemoryQuerySchema.parse(request.query)
    return MemoryPageSchema.parse(await port.listMemory(hermesAgent(request.params), query))
  })
  app.post('/api/agents/:agentId/memory', mutation, async (request) => {
    const agentId = hermesAgent(request.params)
    const { text } = AddMemorySchema.parse(request.body)
    const item = await port.addMemory(agentId, text)
    await announce(agentId)
    return item
  })
  app.delete('/api/agents/:agentId/memory/:id', mutation, async (request) => {
    const { id } = z.object({ id: MemoryIdSchema }).parse(request.params)
    const agentId = hermesAgent(request.params)
    await port.deleteMemory(agentId, id)
    await announce(agentId)
    return { id }
  })

  if (!db) return
  const memory = new PersonMemory({ db, vault })
  const folderOf = (params: unknown): string => {
    const { agentId } = AgentParams.parse(params)
    if (db.read((sqlite) => isRemovedAgent(sqlite, agentId))) throw noSuchAgent()
    return agentId
  }
  app.get('/api/agents/:agentId/memory-folder', guard, async (request) =>
    AgentMemorySchema.parse(memory.look(folderOf(request.params))),
  )
  // No answer holds a text, so no receipt does: what is forgotten later doesn't live on there.
  app.post('/api/agents/:agentId/memory-folder/facts', mutation, async (request) => {
    const { text, path } = MemoryAddRequestSchema.parse(request.body)
    const agentId = folderOf(request.params)
    if (db.read((sqlite) => memoryKeptBy(sqlite, agentId)) === 'outside')
      throw new HttpError(409, 'unsupported', 'Hermes keeps what this agent remembers.')
    return MemoryAddResponseSchema.parse(await memory.add(agentId, text, path))
  })
  app.get('/api/memory-suggestions', guard, async () => MemoryWaitingSchema.parse(memory.waiting()))
  app.post('/api/agents/:agentId/memory-folder/suggestions/:id', mutation, async (request) => {
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(request.params)
    const { accept } = MemoryAnswerRequestSchema.parse(request.body)
    const agentId = folderOf(request.params)
    await memory.answer(agentId, id, accept)
    return AgentMemorySchema.parse(memory.look(agentId))
  })
}
