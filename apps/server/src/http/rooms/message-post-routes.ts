import type { FastifyInstance } from 'fastify'
import type { RoomRouteDeps } from './context.ts'
import { postMessage } from './post-message.ts'
import { MessageBodySchema, ParamsSchema } from './route-schemas.ts'

export function registerMessagePostRoutes(app: FastifyInstance, deps: RoomRouteDeps): void {
  app.post('/api/rooms/:roomId/messages', deps.mutation, async (request) => {
    const { roomId } = ParamsSchema.parse(request.params)
    return postMessage(
      { ...deps, screen: () => app.code?.screen, log: request.log },
      roomId,
      MessageBodySchema.parse(request.body),
    )
  })
}
