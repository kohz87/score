import {
  MemoryForgetRequestSchema,
  MemoryForgetResponseSchema,
  MemoryReadsRequestSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { KnowledgeVault } from '../knowledge/vault.ts'

/** What only a note of an agent's memory has (contract §12, Memory). Everything else it shares with other notes. */
export function registerMemoryNoteRoutes(app: FastifyInstance, vault: KnowledgeVault): void {
  const guard = { preHandler: [humanGuard(app.pairing)] }
  app.put('/api/knowledge/memory/reads', guard, async (request) => {
    const { path, reads } = MemoryReadsRequestSchema.parse(request.body)
    await vault.setReads(path, reads)
    return { path, reads }
  })
  app.post('/api/knowledge/memory/forget', guard, async (request) => {
    const { path } = MemoryForgetRequestSchema.parse(request.body)
    return MemoryForgetResponseSchema.parse(await vault.forgetNote(path))
  })
}
