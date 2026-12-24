import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import { MadeUpTelegram, type Fault } from './telegram.ts'

// Fake mode only (RT.U5-2): plays the person at the other end, so that every step can be tried and pictured without a network.

declare module 'fastify' {
  interface FastifyInstance {
    madeUpTelegram?: MadeUpTelegram
  }
}

const Person = z.object({ id: z.int().positive(), name: z.string().max(100) })
const ActSchema = z.discriminatedUnion('do', [
  z.object({
    ...{ do: z.literal('write'), from: Person, text: z.string().nullable() },
    file: z.object({ name: z.string(), type: z.string().optional(), data: z.string() }).optional(),
    photo: z.boolean().optional(),
    /** Any other field of a message there. */
    more: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({ do: z.literal('press'), from: Person, message: z.int(), data: z.string() }),
  /** `status` null: no more faults. `refused`: no connection. */
  z.object({ do: z.literal('fault'), status: z.union([z.int(), z.literal('refused')]).nullable() }),
  z.object({ do: z.literal('webhook'), url: z.string() }),
])

export function madeUpTelegram() {
  const telegram = new MadeUpTelegram()
  return { net: telegram.net, join: (app: FastifyInstance) => registerRoutes(app, telegram) }
}

function registerRoutes(app: FastifyInstance, telegram: MadeUpTelegram): void {
  app.decorate('madeUpTelegram', telegram)
  const guard = { preHandler: humanGuard(app.pairing) }
  app.get('/api/fake/telegram', guard, async () => ({
    sent: telegram.sent,
    pressesAnswered: telegram.pressesAnswered,
  }))
  app.post('/api/fake/telegram', guard, async (request) => {
    const act = ActSchema.parse(request.body)
    switch (act.do) {
      case 'write': {
        const { from, text, file, photo, more } = act
        const parts = { ...(file ? { file } : {}), ...(photo ? { photo } : {}), ...(more ? { more } : {}) } // prettier-ignore
        return {
          message: telegram.write(from, text, parts as Parameters<typeof telegram.write>[2]),
        }
      }
      case 'press':
        telegram.press(act.from, act.message, act.data)
        return { ok: true }
      case 'fault': {
        const { status } = act
        const fault: Fault | undefined =
          status === null ? undefined : status === 'refused' ? 'refused' : { status }
        telegram.before = () => fault
        return { ok: true }
      }
      case 'webhook':
        telegram.webhook = act.url
        return { ok: true }
    }
  })
}
