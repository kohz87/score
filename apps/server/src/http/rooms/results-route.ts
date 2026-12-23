import { ChatResultsSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { filesOf, type Folders } from '../../domain/exchanges/chat-files.ts'
import { chatMade, decodeResultsCursor } from '../../domain/exchanges/chat-results.ts'
import { snapshot } from '../../hub/snapshot.ts'
import type { RoomRouteDeps } from './context.ts'
import { ParamsSchema } from './route-schemas.ts'

const QuerySchema = z.object({
  before: z.string().min(1).max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(8),
})

/** The files of a chat by job (RT.U1-18). It names files as the job's own Results do; their content needs pairing. */
export function registerRoomResultsRoute(app: FastifyInstance, deps: RoomRouteDeps): void {
  const { db, workspaces } = deps

  /** The folders of the agents that wrote under a full path: only those have to be told apart from other places. */
  async function foldersOf(agentIds: ReadonlySet<string>): Promise<Folders> {
    const read = async (agentId: string): Promise<[string, string[]]> => {
      const info = await workspaces?.info(agentId).catch(() => null)
      const known = info?.available ? [info.root, info.cwd] : []
      const alias = workspaces?.alias(agentId)
      return [
        agentId,
        [...known, ...(known.length > 0 ? [alias] : [])].filter(
          (folder): folder is string => !!folder?.startsWith('/'),
        ),
      ]
    }
    return new Map(await Promise.all([...agentIds].map(read)))
  }

  app.get('/api/rooms/:roomId/results', async (request) => {
    const { roomId } = ParamsSchema.parse(request.params)
    const { before, limit } = QuerySchema.parse(request.query)
    const cursor = before === undefined ? undefined : decodeResultsCursor(before, roomId)
    const { asOfSeq, data } = snapshot(db, (sqlite) => chatMade(sqlite, roomId, limit, cursor))
    const folders = await foldersOf(
      new Set(
        data.jobs.flatMap(({ made }) =>
          made.flatMap((one) =>
            'path' in one && one.path.trim().startsWith('/') ? [one.agentId] : [],
          ),
        ),
      ),
    )
    return ChatResultsSchema.parse({
      asOfSeq,
      jobs: data.jobs
        .map(({ made, ...job }) => ({ ...job, ...filesOf(made, folders) }))
        // Only secret files: nothing a person may see here.
        .filter(
          ({ files, outside, pages, cut, morePages }) =>
            files.length > 0 || outside > 0 || pages.length > 0 || cut || morePages,
        ),
      nextCursor: data.nextCursor,
    })
  })
}
