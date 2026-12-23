import { WorkspaceBaseRequestSchema, WorkspaceBaseSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { Config } from '../config.ts'
import type { ScoreDb } from '../db/index.ts'
import { setWorkspaceBase, workspaceBase } from '../workspace/base.ts'
import { rootPolicyFor } from '../workspace/root-policy.ts'

/** Contract §10: where new agents' workspaces are made. */
export function registerWorkspaceBaseRoutes(
  app: FastifyInstance,
  { config, db }: { config: Config; db: ScoreDb },
): void {
  app.get('/api/settings/workspaces', async () =>
    WorkspaceBaseSchema.parse(workspaceBase(config, db)),
  )
  app.put(
    '/api/settings/workspaces',
    { preHandler: [humanGuard(app.pairing)] },
    async (request) => {
      const { base } = WorkspaceBaseRequestSchema.parse(request.body)
      return WorkspaceBaseSchema.parse(
        await setWorkspaceBase(config, db, rootPolicyFor(config, db), base),
      )
    },
  )
}
