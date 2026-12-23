import type { FastifyInstance } from 'fastify'
import { BotInputSchema, BotTakeoverRefSchema, BotTakeoverRequestSchema } from '@score/contract'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import type { ScreenPort } from '../desks/screen-port.ts'
import { SHARED_DESK } from '../desks/types.ts'
import { readAgent } from '../domain/agents.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import { FRESH_AUTH_MS } from '../terminal/tickets.ts'
import { sessionKey } from './session.ts'

const UNLOCK_MS = 5 * 60_000
const ParamsSchema = z.object({ agentId: z.string().min(1).max(100) })

/**
 * 3.17.0 (owner): take over an agent's Bot Desktop (docs/briefs/3.17.0-take-over.md). A paired person with the
 * security password (or a session unlocked with it in the last 5 minutes, which a passkey can do) takes control
 * through the screen's lease (Hermes' or Score's own); only that browser session then sees the screen and sends input.
 * RT.R6-7: the same four routes for the shared browser, which is no agent's.
 */
export function registerBotTakeoverRoutes(
  app: FastifyInstance,
  options: {
    port: EnginePort
    db: ScoreDb
    security: SecurityPassword | undefined
    clock?: () => number
  },
): void {
  const guard = humanGuard(app.pairing)
  const { port } = options

  function agentOf(params: unknown) {
    const { agentId } = ParamsSchema.parse(params)
    const agent = readAgent(options.db.sqlite, agentId)
    if (!agent || (agent.lifecycle && agent.lifecycle.state !== 'ready'))
      throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    return agentId
  }
  const shared = () => SHARED_DESK
  registerFor('/api/agents/:agentId/bot-screen', agentOf, () => port)
  registerFor('/api/shared-browser', shared, () => port.desks ?? {})

  function supported<T>(method: T | undefined): T {
    if (!method) throw new HttpError(501, 'unsupported', 'Taking over isn’t available here.')
    return method
  }
  function lost() {
    return new HttpError(409, 'conflict', 'You don’t have control of this screen any more.')
  }

  function registerFor(
    base: string,
    idOf: (params: unknown) => string,
    screens: () => Partial<ScreenPort>,
  ): void {
    app.post(
      `${base}/take-over`,
      // No idempotency receipt: a replayed key would hand another session this takeover's answer, and a repeated take
      // is harmless (the second one answers busy).
      { preHandler: guard },
      async (request) => {
        const agentId = idOf(request.params)
        const body = BotTakeoverRequestSchema.parse(request.body ?? {})
        const cookie = request.headers.cookie
        // An unlocked session, a passkey (or password) proved moments ago (consumed, as the terminal's ticket does), or
        // the password itself.
        const session = app.pairing.pairedSession(cookie)
        const fresh =
          body.password === undefined &&
          session !== undefined &&
          app.pairing.takeFresh(session, FRESH_AUTH_MS)
        if (!fresh && !app.pairing.touchUnlock(cookie, UNLOCK_MS)) {
          if (!options.security) throw new HttpError(501, 'unsupported', 'Not available here.')
          await options.security.verify(body.password, sessionKey(cookie))
        }
        const take = supported(screens().botScreenTake?.bind(screens()))
        const result = await take(agentId, sessionKey(cookie))
        if (!result.ok)
          throw new HttpError(
            result.code === 'busy' || result.code === 'not_running'
              ? 409
              : result.code === 'unavailable'
                ? 503
                : 502,
            result.code === 'busy' || result.code === 'not_running' ? 'conflict' : 'unavailable',
            result.message,
          )
        return {
          takeoverId: result.takeoverId,
          since: new Date(result.since).toISOString(),
          expiresAt: new Date(result.expiresAt).toISOString(),
        }
      },
    )

    // Input is never replayed (a retried batch would type twice): no receipts, and the page never retries a batch.
    app.post(`${base}/input`, { preHandler: guard }, async (request, reply) => {
      const agentId = idOf(request.params)
      const { takeoverId, events } = BotInputSchema.parse(request.body)
      const input = supported(screens().botScreenInput?.bind(screens()))
      if ((await input(agentId, sessionKey(request.headers.cookie), takeoverId, events)) !== 'sent')
        throw lost()
      return reply.code(204).send()
    })

    app.post(`${base}/heartbeat`, { preHandler: guard }, async (request, reply) => {
      const agentId = idOf(request.params)
      const { takeoverId } = BotTakeoverRefSchema.parse(request.body)
      const beat = supported(screens().botScreenHeartbeat?.bind(screens()))
      if (!beat(agentId, sessionKey(request.headers.cookie), takeoverId)) throw lost()
      return reply.code(204).send()
    })

    // Handing back twice, or after control already went back, is fine: the agent has its screen either way.
    app.post(`${base}/hand-back`, { preHandler: guard }, async (request, reply) => {
      const agentId = idOf(request.params)
      const { takeoverId } = BotTakeoverRefSchema.parse(request.body)
      const handBack = supported(screens().botScreenHandBack?.bind(screens()))
      await handBack(agentId, sessionKey(request.headers.cookie), takeoverId)
      return reply.code(204).send()
    })
  }
}
