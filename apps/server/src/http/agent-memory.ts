import {
  AddMemorySchema,
  MemoryIdSchema,
  MemoryPageSchema,
  MemoryQuerySchema,
  type MemoryItem,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { humanGuard } from '../auth/human.ts'
import { noSuchAgent } from '../domain/score-agents/lifecycle.ts'
import {
  addNote,
  memoryPage,
  notesOf,
  noteText,
  removeNote,
} from '../domain/score-agents/memory.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { capabilitiesOf } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { blankNote } from '../runtimes/score/blank-note.ts'
import { AgentParams, type AgentTabSupport } from './agent-tab-support.ts'
import { textsOutsideReceipts } from './score-agent-receipts.ts'

/** What an agent remembers (contract §8 and §25). Score keeps the notes of its own agents; the others' engine is asked. */
export function registerAgentMemoryRoutes(
  app: FastifyInstance,
  port: EnginePort,
  { mutation, announce, db, ingest, clock }: AgentTabSupport,
): void {
  /** Score's database when the agent is one of its own, a removed one included; else null. */
  const store = (agentId: string) =>
    db?.read((sqlite) => capabilitiesOf(sqlite, agentId)?.ownProviders) ? db : null
  const assertThere = (sqlite: DatabaseSync, agentId: string) => {
    if (!getScoreAgent(sqlite, agentId)) throw noSuchAgent()
  }
  const now = () => new Date(clock()).toISOString()

  app.get(
    '/api/agents/:agentId/memory',
    { preHandler: humanGuard(app.pairing) },
    async (request) => {
      const { agentId } = AgentParams.parse(request.params)
      const query = MemoryQuerySchema.parse(request.query)
      const own = store(agentId)
      return MemoryPageSchema.parse(
        own
          ? own.read((sqlite) => {
              assertThere(sqlite, agentId)
              return memoryPage(sqlite, agentId, query)
            })
          : await port.listMemory(agentId, query),
      )
    },
  )

  const adding = {
    ...mutation,
    // A deleted note is gone, so the receipt of the request that made it may not keep its text.
    onSend: textsOutsideReceipts(
      mutation.onSend,
      ({ text, ...rest }, request) =>
        typeof text === 'string' && store(AgentParams.parse(request.params).agentId) ? rest : null,
      (request, body) => ({
        ...body,
        text: noteText(AddMemorySchema.parse(request.body).text),
      }),
    ),
  }
  app.post('/api/agents/:agentId/memory', adding, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    const { text } = AddMemorySchema.parse(request.body)
    const own = store(agentId)
    const item: MemoryItem = own
      ? own.tx((sqlite) => {
          assertThere(sqlite, agentId)
          const note = { agentId, about: 'work', text, by: { kind: 'person' } } as const
          return addNote(sqlite, note, now())
        })
      : await port.addMemory(agentId, text)
    await announce(agentId)
    return item
  })

  app.delete('/api/agents/:agentId/memory/:id', mutation, async (request) => {
    const { agentId, id } = AgentParams.extend({ id: MemoryIdSchema }).parse(request.params)
    if (store(agentId))
      // There with the database.
      await ingest!.submit({
        source: 'agent-tabs',
        identity: randomUUID(),
        apply({ sqlite }) {
          assertThere(sqlite, agentId)
          const note = notesOf(sqlite, agentId).find((one) => one.id === id)
          if (!note || !removeNote(sqlite, agentId, id, now()))
            throw new HttpError(404, 'not_found', 'Couldn’t find that memory entry.')
          return blankNote(sqlite, agentId, note.text)
        },
      })
    else await port.deleteMemory(agentId, id)
    await announce(agentId)
    return { id }
  })
}
