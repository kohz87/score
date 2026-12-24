import {
  MemoryForgetRequestSchema,
  MemoryForgetResponseSchema,
  MemoryKeptSchema,
  MemoryReadsRequestSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import { HttpError } from '../errors.ts'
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
    const { path, line } = MemoryForgetRequestSchema.parse(request.body)
    if (line === undefined) await vault.forgetNote(path)
    else if (!(await vault.forgetFact(path, line)))
      throw new HttpError(404, 'not_found', 'This line isn’t there any more.')
    return MemoryForgetResponseSchema.parse({ path })
  })
  app.get('/api/knowledge/memory/kept', guard, async (request) => {
    const { path } = z.object({ path: z.string().min(1).max(1024) }).parse(request.query)
    return MemoryKeptSchema.parse(await vault.memoryKept(path))
  })
}
