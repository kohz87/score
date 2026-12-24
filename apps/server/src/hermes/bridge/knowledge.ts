import {
  BridgeKnowledgeAppendRequestSchema,
  BridgeKnowledgeListRequestSchema,
  BridgeKnowledgeListResponseSchema,
  BridgeKnowledgeReadRequestSchema,
  BridgeKnowledgeReadResponseSchema,
  BridgeKnowledgeSearchRequestSchema,
  BridgeKnowledgeSearchResponseSchema,
  BridgeKnowledgeTagRequestSchema,
  BridgeKnowledgeTagResponseSchema,
  BridgeKnowledgeWriteRequestSchema,
  BridgeKnowledgeWriteResponseSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { ScoreDb } from '../../db/index.ts'
import { HttpError } from '../../errors.ts'
import type { KnowledgeAgentApi } from '../../knowledge/agent-api.ts'
import { assertMayWriteNote, meetNotes } from '../../mcp/handlers/stranger-words.ts'
import type { Producer } from './registry.ts'

// Contract §11 "Knowledge tools". The agent is the authenticated producer's profile; bodies never name one.
export function registerBridgeKnowledgeRoutes(
  app: FastifyInstance,
  deps: { api: KnowledgeAgentApi; db: ScoreDb; authenticate(value: unknown): Producer },
): void {
  const { api, db, authenticate } = deps
  const options = {
    // Two bodies of up to 256 KiB, escaped, plus the envelope.
    bodyLimit: 2 * 1024 * 1024,
    onRequest: async (request: { headers: { authorization?: string } }) => {
      authenticate(request.headers.authorization)
    },
  }
  // Contract §11: unknown isolation is observe-only, so the producer may read but never change notes.
  const writer = (request: { headers: { authorization?: string } }) => {
    const producer = authenticate(request.headers.authorization)
    if (producer.isolation === 'unknown')
      throw new HttpError(
        403,
        'observe_only',
        'This agent is read-only: Score can’t tell how isolated it is, so it can’t change notes.',
      )
    return producer.profile
  }
  /** Words of strangers go into no memory, and mark every other note they go into. */
  const may = (agentId: string, path: string) =>
    db.tx((sqlite) => assertMayWriteNote(sqlite, { agentId }, path))
  const agent = (request: { headers: { authorization?: string } }) =>
    authenticate(request.headers.authorization).profile

  app.post('/bridge/v1/knowledge/search', options, async (request) => {
    const body = BridgeKnowledgeSearchRequestSchema.parse(request.body)
    const agentId = agent(request)
    const found = api.search(agentId, body.query, body.limit)
    const paths = found.items.map((hit) => hit.path)
    return BridgeKnowledgeSearchResponseSchema.parse(
      db.tx((sqlite) => meetNotes(sqlite, { agentId }, found, paths)),
    )
  })
  app.post('/bridge/v1/knowledge/read', options, async (request) => {
    const body = BridgeKnowledgeReadRequestSchema.parse(request.body)
    const agentId = agent(request)
    const note = await api.read(agentId, body.path)
    return BridgeKnowledgeReadResponseSchema.parse(
      db.tx((sqlite) => meetNotes(sqlite, { agentId }, note, [note.path])),
    )
  })
  app.post('/bridge/v1/knowledge/list', options, async (request) => {
    const body = BridgeKnowledgeListRequestSchema.parse(request.body)
    return BridgeKnowledgeListResponseSchema.parse(await api.list(agent(request), body.folder))
  })
  app.post('/bridge/v1/knowledge/write', options, async (request) => {
    const body = BridgeKnowledgeWriteRequestSchema.parse(request.body)
    const agentId = writer(request)
    return BridgeKnowledgeWriteResponseSchema.parse(
      await api.write(agentId, body.path, body.body, body.expectedEtag, () =>
        may(agentId, body.path),
      ),
    )
  })
  app.post('/bridge/v1/knowledge/append', options, async (request) => {
    const body = BridgeKnowledgeAppendRequestSchema.parse(request.body)
    const agentId = writer(request)
    may(agentId, body.path)
    return BridgeKnowledgeWriteResponseSchema.parse(await api.append(agentId, body.path, body.text))
  })
  app.post('/bridge/v1/knowledge/tag', options, async (request) => {
    const { path, add, remove } = BridgeKnowledgeTagRequestSchema.parse(request.body)
    const agentId = writer(request)
    return BridgeKnowledgeTagResponseSchema.parse(
      await api.tag(agentId, path, { add, remove }, () => may(agentId, path)),
    )
  })
}
