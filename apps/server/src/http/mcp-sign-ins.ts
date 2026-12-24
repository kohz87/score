import {
  canReturnTo,
  FinishSignInRequestSchema,
  FinishSignInResponseSchema,
  SIGN_IN_RETURN_PATH,
  SignOutRequestSchema,
  StartGoogleSignInRequestSchema,
  StartSignInRequestSchema,
  StartSignInResponseSchema,
  type StartSignInRequest,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { FlowError, type FlowProblem, type Visitor } from '../domain/connector-sign-in/flow.ts'
import type { SignIns } from '../domain/connector-sign-in/sign-ins.ts'
import { memberRow } from '../domain/connector-sign-in/store.ts'
import { listWithKey } from '../domain/mcp-servers/listing.ts'
import { mcpServerRow } from '../domain/mcp-servers/store.ts'
import { HttpError } from '../errors.ts'
import { McpError } from '../net/mcp-client.ts'
import { SignInError, type SignInProblem } from '../net/oauth-client.ts'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { sessionKey } from './session.ts'

const Params = z.object({ id: z.string().min(1).max(64) })

const FLOW_SAID: Record<FlowProblem, [number, string, string]> = {
  needs_client: [
    422,
    'client_needed',
    'This service doesn’t register Score by itself. Enter a client ID you made there.',
  ],
  over: [
    410,
    'sign_in_over',
    'This sign-in is over, or it began in another browser. Start it again in this one.',
  ],
  said_no: [422, 'sign_in_refused', 'The service didn’t let Score in. Nothing was stored.'],
  other_service: [
    422,
    'sign_in_refused',
    'Another service answered than the one you were sent to, so Score stopped.',
  ],
  changed: [409, 'conflict', 'This connector changed meanwhile. Start the sign-in again.'],
  not_lasting: [
    422,
    'sign_in_refused',
    'Google gave a sign-in that ends in an hour, so Score didn’t keep it. Start it again.',
  ],
  nothing_allowed: [
    422,
    'sign_in_refused',
    'Nothing you ticked in Score was allowed at Google. Start again and tick it there too.',
  ],
  wider: [
    422,
    'sign_in_refused',
    'Google gave more than you ticked, so Score didn’t keep it. Start it again.',
  ],
  look: [
    409,
    'look_first',
    'The page now says where this sign-in leads. Read that line, and go on only if you expect it.',
  ],
}
const REFUSED = 'The service refused. Check the client ID, its secret and the return address there.'
const SERVICE_SAID: Record<SignInProblem, string> = {
  no_sign_in: 'This address doesn’t say where to sign in. It may take a token instead.',
  no_pkce:
    'The sign-in of this service lacks a protection Score insists on (PKCE), so Score stopped.',
  address:
    'The sign-in leads to an address Score doesn’t open. On your own network Score opens only this connector’s own computer; everywhere else it wants https.',
  unreachable: 'Score couldn’t reach the sign-in service. Try again.',
  ended: 'The service didn’t take the sign-in you came back with. Start it again.',
  client: 'The service didn’t take the client ID or its secret. Check both and start again.',
  scope: REFUSED,
  resource: REFUSED,
  request: REFUSED,
  refused: REFUSED,
  unreadable: 'Score couldn’t read the answer of the sign-in service.',
}
/** Only words of Score: what a service says can be anything. */
function said(error: unknown): unknown {
  if (error instanceof FlowError) return new HttpError(...FLOW_SAID[error.code])
  if (error instanceof SignInError)
    return new HttpError(502, 'sign_in_failed', SERVICE_SAID[error.code])
  if (error instanceof McpError) return new HttpError(502, 'mcp_error', error.message)
  return error
}

/**
 * Signing in to connectors in the browser (contract section 24). Nothing here is kept for a repeat of the same request: an
 * answer holds the state of a sign-in, and a return works once.
 */
export function registerMcpSignInRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    signIns: SignIns
    security: Pick<SecurityPassword, 'verify'> | undefined
    net?: PinnedDeps | undefined
    clock?: (() => number) | undefined
  },
): void {
  const { db, signIns, security, net, clock = Date.now } = deps
  const { flow, keys } = signIns
  const mutation = {
    onRequest: async (_: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'no-store')
    },
    preHandler: [humanGuard(app.pairing)],
  }
  /** Who asks, and where a service sends them back to: the address this browser has open, which the guard has checked. */
  function visitor(request: FastifyRequest): Visitor {
    const { origin } = request.headers
    if (origin === undefined || !canReturnTo(origin, 'service'))
      throw new HttpError(
        422,
        'no_return',
        'A sign-in can’t come back to this address. Open Score on its computer, through a tunnel, or at its https name.',
      )
    return {
      browser: sessionKey(request.headers.cookie),
      returnTo: `${origin}${SIGN_IN_RETURN_PATH}`,
    }
  }
  async function verify(request: FastifyRequest, password: string): Promise<void> {
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
  }
  const typed = ({
    clientId,
    clientSecret,
  }: Pick<StartSignInRequest, 'clientId' | 'clientSecret'>) =>
    clientId === undefined ? null : { id: clientId, secret: clientSecret ?? null }
  async function saying<T>(work: Promise<T>): Promise<T> {
    try {
      return await work
    } catch (error) {
      throw said(error)
    }
  }
  const rowOf = (request: FastifyRequest) => {
    const row = mcpServerRow(db.sqlite, Params.parse(request.params).id)
    if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that server.')
    return row
  }

  app.post('/api/mcp-servers/:id/sign-in', mutation, async (request) => {
    const row = rowOf(request)
    const body = StartSignInRequestSchema.parse(request.body)
    if (memberRow(db.sqlite, row.id)?.signInId.endsWith(':'))
      throw new HttpError(422, 'bad_request', 'Google’s connectors have a sign-in of their own.')
    if (row.auth !== 'none')
      throw new HttpError(422, 'bad_request', 'This connector has a token. Remove it first.')
    const who = visitor(request)
    await verify(request, body.password)
    return StartSignInResponseSchema.parse({
      address: await saying(flow.start(row, who, typed(body), body.shown ?? null)),
    })
  })

  app.post('/api/mcp-sign-ins/google', mutation, async (request) => {
    const body = StartGoogleSignInRequestSchema.parse(request.body)
    const who = visitor(request)
    if (!canReturnTo(request.headers.origin!, 'google'))
      throw new HttpError(
        422,
        'no_return',
        'Google doesn’t send anybody back to this address. Open Score on its computer, through a tunnel, or at its https name.',
      )
    await verify(request, body.password)
    return StartSignInResponseSchema.parse({
      address: await saying(flow.startGoogle(body.rights, who, typed(body))),
    })
  })

  app.post('/api/mcp-sign-ins/finish', mutation, async (request) => {
    const body = FinishSignInRequestSchema.parse(request.body)
    const ids = await saying(flow.finish(visitor(request), body))
    const now = () => new Date(clock()).toISOString()
    // So that the page has the tools at once. One that doesn't answer now is asked by Test, or at the next turn.
    await Promise.allSettled(
      ids.map((id) => listWithKey({ db, net, now, keys }, mcpServerRow(db.sqlite, id)!)),
    )
    return FinishSignInResponseSchema.parse({ ids })
  })

  app.post('/api/mcp-servers/:id/sign-out', mutation, async (request, reply) => {
    const row = rowOf(request)
    SignOutRequestSchema.parse(request.body ?? {})
    flow.signOut(row.id)
    return reply.code(204).send()
  })
}
