import {
  CodingSignInSchema,
  isPersonalRuntime,
  OfferedCodingRuntimeSchema,
  PersonalCodingRuntimeSchema,
  StartCodingSignInRequestSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import { HttpError } from '../errors.ts'
import type { CodingSignIn } from '../runtimes/coding/sign-in.ts'
import { sessionKey } from './session.ts'

const Params = z.object({
  runtime: OfferedCodingRuntimeSchema.exclude(PersonalCodingRuntimeSchema.options),
})
const ROOT = '/api/coding-agents/runtimes/:runtime/sign-in'

/**
 * Whether a coding program is signed in, and Codex's sign-in with ChatGPT (RT.CX-1): Score signs in to no other. The answers
 * can hold the one-time code, so all three need a paired person, are never cached and never kept as a receipt
 * (`Idempotency-Key` has no use: there is one sign-in at a time, and starting again finds it).
 */
export function registerCodingSignInRoutes(
  app: FastifyInstance,
  deps: { signIn: CodingSignIn; security: SecurityPassword | undefined },
): void {
  const { signIn, security } = deps
  const guard = {
    onRequest: async (_: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'no-store')
    },
    preHandler: humanGuard(app.pairing),
  }
  const answer = async (fresh = false) => CodingSignInSchema.parse(await signIn.view(fresh))

  app.get(ROOT, guard, async (request) => {
    const { runtime } = z.object({ runtime: OfferedCodingRuntimeSchema }).parse(request.params)
    const { fresh } = z.object({ fresh: z.enum(['1']).optional() }).parse(request.query)
    return isPersonalRuntime(runtime)
      ? CodingSignInSchema.parse(await signIn.statusOf(runtime, fresh === '1'))
      : answer(fresh === '1')
  })

  // The security password, as for a key and for moving an agent to Codex: whoever types the code decides whose ChatGPT
  // account gets everything Codex agents read from then on.
  app.post(ROOT, guard, async (request, reply) => {
    Params.parse(request.params)
    const { password } = StartCodingSignInRequestSchema.parse(request.body)
    if (!security) throw new HttpError(501, 'unsupported', 'Signing in isn’t available here.')
    await security.verify(password, sessionKey(request.headers.cookie))
    await signIn.start()
    return reply.code(202).send(await answer())
  })

  app.delete(`${ROOT}/:id`, guard, async (request) => {
    const { id } = Params.extend({ id: z.uuid() }).parse(request.params)
    signIn.cancel(id)
    return answer()
  })
}
