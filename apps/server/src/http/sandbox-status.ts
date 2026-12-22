import { SandboxStatusSchema, type SandboxStatus } from '@score/contract'
import type { FastifyInstance } from 'fastify'

/** Whether commands of Score's own agents can run here (contract section 24). Sentences only: no path and no version. */
export function registerSandboxStatusRoute(
  app: FastifyInstance,
  status: () => Promise<SandboxStatus>,
): void {
  app.get('/api/settings/sandbox', async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    return SandboxStatusSchema.parse(await status())
  })
}
