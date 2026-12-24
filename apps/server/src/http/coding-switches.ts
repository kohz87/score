import {
  CodingSwitchesResponseSchema,
  CodingSwitchPatchSchema,
  CodingSwitchSchema,
  SwitchedCodingRuntimeSchema,
  type CodingSignedIn,
  type CodingSwitch,
  type SwitchedCodingRuntime,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { reconcileAgents } from '../domain/agents.ts'
import { readSwitch, writeSwitch } from '../engines/switches.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { driverFor } from '../runtimes/coding/drivers.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import { sessionKey } from './session.ts'

const ROOT = '/api/coding-agents/switches'
/** The page asks again and again; each question starts the program for a moment. As long as for Codex. */
const ANSWER_MS = 60_000

/**
 * The switches of the coding programs that a person can turn off (RT.CC-1, RT.CC-5, contract §8). Turning one off counts at
 * once and needs nothing. Turning it on again needs the security password: somebody turned it off on purpose.
 */
export function registerCodingSwitchRoutes(
  app: FastifyInstance,
  deps: {
    coding: CodingRuntime
    db: ScoreDb
    ingest: Ingest
    security: Pick<SecurityPassword, 'verify'> | undefined
    clock?: () => number
  },
): void {
  const { coding, db, ingest, security, clock = Date.now } = deps
  const guard = {
    onRequest: async (_: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'no-store')
    },
    preHandler: humanGuard(app.pairing),
  }
  const answers = new Map<
    SwitchedCodingRuntime,
    { at: number; signedIn: Promise<CodingSignedIn> }
  >()

  async function programOf(
    runtime: SwitchedCodingRuntime,
    fresh: boolean,
  ): Promise<CodingSwitch['program']> {
    const driver = driverFor(runtime)
    const cli = await coding.locator.detect(driver, { fresh })
    const { state, version, message } = cli
    // Off, also when it was turned off during the question.
    if (state === 'not_supported') return null
    if (state === 'not_installed') return { state, version, message, signedIn: 'unknown' }
    let known = answers.get(runtime)
    if (fresh || known === undefined || clock() - known.at >= ANSWER_MS) {
      // The question itself is kept, so two windows ask it once.
      known = { at: clock(), signedIn: coding.locator.signedIn(driver) }
      answers.set(runtime, known)
    }
    const signedIn = await known.signedIn
    // A newer version that runs needs no words (decision 157); one whose help changed says so here, not first in a chat.
    return { state, version, message: await coding.problemOf(driver, cli), signedIn }
  }
  async function view(runtime: SwitchedCodingRuntime, fresh = false): Promise<CodingSwitch> {
    const program = await programOf(runtime, fresh)
    const { on, atOnce } = readSwitch(db.sqlite, runtime)
    const { label } = driverFor(runtime)
    return CodingSwitchSchema.parse({ runtime, label, on, atOnce, program: on ? program : null })
  }

  app.get(ROOT, guard, async (request) => {
    const { fresh } = z.object({ fresh: z.enum(['1']).optional() }).parse(request.query)
    const items = SwitchedCodingRuntimeSchema.options.map((id) => view(id, fresh === '1'))
    return CodingSwitchesResponseSchema.parse({ items: await Promise.all(items) })
  })

  app.patch(`${ROOT}/:runtime`, guard, async (request) => {
    const { runtime } = z.object({ runtime: SwitchedCodingRuntimeSchema }).parse(request.params)
    const { on, atOnce, password } = CodingSwitchPatchSchema.parse(request.body)
    const confirmed = on === true && !readSwitch(db.sqlite, runtime).on
    if (confirmed) {
      if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
      await security.verify(password, sessionKey(request.headers.cookie))
    }
    await ingest.submit({
      ...{ source: 'coding-switch', identity: randomUUID() },
      apply: ({ sqlite }) => {
        // Another window may have turned it off since: on again takes the password.
        if (on === true && !confirmed && !readSwitch(sqlite, runtime).on)
          throw new HttpError(
            409,
            'conflict',
            'This was changed somewhere else. Reload and try again.',
          )
        writeSwitch(sqlite, runtime, { on, atOnce })
        return []
      },
    })
    answers.delete(runtime)
    coding.switched(runtime)
    if (on !== undefined) await reconcileAgents(ingest, await coding.details())
    return view(runtime)
  })
}
