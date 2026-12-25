import {
  CreateMcpServerRequestSchema,
  McpServerSchema,
  McpServersResponseSchema,
  McpToolSchema,
  PatchMcpServerRequestSchema,
  PutMcpServerAgentsRequestSchema,
  PutMcpToolLevelRequestSchema,
  RunMcpToolsRequestSchema,
  TestMcpServerRequestSchema,
  type McpServer,
  type McpTool,
  type PatchMcpServerRequest,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest, onSendHookHandler } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import type { ConnectorPrograms } from '../connector-programs/programs.ts'
import { typedKeys } from '../domain/connector-sign-in/keys.ts'
import type { SignIns } from '../domain/connector-sign-in/sign-ins.ts'
import { signInStateOf } from '../domain/connector-sign-in/store.ts'
import { forgetAnswered } from '../domain/mcp-servers/answered.ts'
import { listWithKey } from '../domain/mcp-servers/listing.ts'
import {
  insertMcpServer,
  isProgram,
  listMcpServerRows,
  mcpServerRow,
  patchMcpServer,
  removeMcpServer,
  setMcpAgents,
  type McpSecrets,
  type McpServerRow,
} from '../domain/mcp-servers/store.ts'
import { mcpToolsOf, setMcpToolLevel } from '../domain/mcp-servers/tools.ts'
import { listScoreAgents } from '../domain/score-agents/store.ts'
import { HttpError } from '../errors.ts'
import { redactLogError } from '../logging.ts'
import { addressProblem } from '../net/address-problem.ts'
import { McpError } from '../net/mcp-client.ts'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { requestIdempotency } from './idempotency.ts'
import { assertNoSecretIn, labelOf, mcpServerView, shownTool } from './mcp-server-view.ts'
import { sessionKey } from './session.ts'

const ROOT = '/api/mcp-servers'
const Params = z.object({ id: z.string().min(1).max(64) })
/** What Score says itself, and what would change how a message is read. The pinned client leaves most of them out unsaid. */
const TAKEN_HEADER =
  /^(?:host|cookie|connection|content-.*|transfer-encoding|accept|accept-encoding|upgrade|expect|te|trailer|keep-alive|user-agent|last-event-id|mcp-.*|proxy-.*)$/i

const badRequest = (status: number, message: string) =>
  new HttpError(status, 'bad_request', message)
const conflict = (message: string, details?: unknown) =>
  new HttpError(409, 'conflict', message, details)
const notFound = () => new HttpError(404, 'not_found', 'Couldn’t find that server.')

/** The one spelling an address is stored in. A slash at the end stays: to a server it can be another address. */
function addressOf(typed: string, local: boolean): { url: string; origin: string } {
  const problem = addressProblem(typed, local)
  if (problem) throw new HttpError(422, 'bad_address', problem)
  const { href, origin } = new URL(typed)
  // Spelling a character as %XX makes it longer; an address over the limit could be stored and never answered.
  if (!McpServerSchema.shape.url.safeParse(href).success)
    throw new HttpError(422, 'bad_address', 'This address is too long.')
  return { url: href, origin }
}
function headerOf(name: string): string {
  if (TAKEN_HEADER.test(name)) throw badRequest(422, 'Score needs this header itself.')
  return name
}
function assertSecret(secret: string): void {
  if (secret !== secret.trim()) throw badRequest(400, 'A secret has no spaces around it.')
  if (secret.includes('://')) throw badRequest(422, 'This is an address, not a secret.')
}
/** The server with the changes in `body`, or the refusal. `seal` is asked only for a new secret. */
function patched(
  row: McpServerRow,
  body: PatchMcpServerRequest,
  seal: (at: { id: string; origin: string }, secret: string) => string,
): McpServerRow {
  const local = body.local ?? row.local
  const at =
    body.url === undefined && body.local === undefined ? row : addressOf(body.url ?? row.url, local)
  // The secret stays only at the address it was given for.
  const kept = at.origin === row.origin ? row.secretSealed : null
  const auth = body.auth ?? (kept === null && body.secret === undefined ? 'none' : row.auth)
  const next = {
    ...row,
    label: body.label === undefined ? row.label : labelOf(body.label),
    url: at.url,
    origin: at.origin,
    local,
    auth,
  }
  if (auth === 'none') {
    if (body.secret !== undefined || body.headerName !== undefined)
      throw badRequest(400, 'Choose how the server takes the secret.')
    return { ...next, headerName: null, secretSealed: null }
  }
  if (auth === 'bearer' && body.headerName !== undefined)
    throw badRequest(400, 'Only a secret in a header of its own has a header name.')
  const headerName = auth === 'header' ? (body.headerName ?? row.headerName) : null
  if (auth === 'header' && headerName === null) throw badRequest(400, 'Name the header.')
  const secretSealed =
    body.secret === undefined ? kept : seal({ id: row.id, origin: at.origin }, body.secret)
  if (secretSealed === null) throw badRequest(400, 'Enter the secret for this address.')
  return { ...next, headerName: headerName && headerOf(headerName), secretSealed }
}

/** Outside MCP servers of Score's own agents (contract section 24). A secret goes in once; no answer, log or receipt holds it. */
export function registerMcpServerRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    secrets: McpSecrets
    /** Left out: no connector can be signed in to. */
    signIns?: SignIns | undefined
    /** Without it nothing that needs the password can be done. */
    security: Pick<SecurityPassword, 'verify'> | undefined
    /** Left out: the real network. */
    net?: PinnedDeps | undefined
    clock?: (() => number) | undefined
    /** Left out: no connector is a program here. */
    programs?: ConnectorPrograms | undefined
  },
): void {
  const { db, secrets, signIns, security, net, clock = Date.now, programs } = deps
  const keys = signIns?.keys ?? typedKeys(secrets)
  const now = () => new Date(clock()).toISOString()
  // A body here can hold a secret or the password, a mistyped one too: no receipt may confirm a guess at it.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const keepReceipt = receipts.onSend as unknown as (
    request: FastifyRequest,
    reply: FastifyReply,
    payload: unknown,
  ) => Promise<unknown>
  /** A long list of tools doesn't fit a receipt. What was done was done: a repeat then answers 409 and does nothing. */
  const onSend: onSendHookHandler<unknown> = async (request, reply, payload) => {
    try {
      return await keepReceipt(request, reply, payload)
    } catch (error) {
      request.log.warn({ err: redactLogError(error, request.headers) }, 'Receipt not kept')
      return payload
    }
  }
  const onRequest = async (_: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
  }
  const read = { onRequest }
  const mutation = { onRequest, preHandler: [humanGuard(app.pairing), receipts.preHandler], onSend }

  const idOf = (request: FastifyRequest) => Params.parse(request.params).id
  function rowOf(sqlite: DatabaseSync, id: string): McpServerRow {
    const row = mcpServerRow(sqlite, id)
    if (!row) throw notFound()
    return row
  }
  /** Null too when it doesn't open: then there is nothing to hide. */
  function secretOf(row: McpServerRow): string | null {
    try {
      return secrets.open(row)
    } catch {
      return null
    }
  }
  const view = (sqlite: DatabaseSync, row: McpServerRow) => mcpServerView(sqlite, row, programs)
  async function verifyPassword(request: FastifyRequest, password: string): Promise<void> {
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
  }
  const sealFor =
    (request: FastifyRequest) => (at: { id: string; origin: string }, secret: string) => {
      try {
        return secrets.seal(at, secret)
      } catch (error) {
        request.log.error({ err: redactLogError(error, request.headers) }, 'Secret not sealed')
        throw new HttpError(
          503,
          'security_store_unavailable',
          'Can’t read the file that protects saved keys, so this secret wasn’t saved. Check `sealing.key` in Score’s folder.',
        )
      }
    }

  async function testProgram(id: string): Promise<McpServer> {
    try {
      await programs?.list(id)
    } catch (error) {
      if (error instanceof McpError) throw new HttpError(502, 'mcp_error', error.message)
      throw error
    }
    return db.read((sqlite) => view(sqlite, rowOf(sqlite, id)))
  }

  // The redactor knows every stored secret before the first request (design 5.1).
  for (const row of listMcpServerRows(db.sqlite)) secretOf(row)

  app.get(ROOT, read, async () =>
    db.read((sqlite) => {
      const rows = listMcpServerRows(sqlite)
      return McpServersResponseSchema.parse({ items: rows.map((row) => view(sqlite, row)) })
    }),
  )

  app.post(ROOT, mutation, async (request, reply) => {
    const body = CreateMcpServerRequestSchema.parse(request.body)
    const { id, local, auth, secret, password } = body
    const at = addressOf(body.url, local)
    const headerName = body.headerName === undefined ? null : headerOf(body.headerName)
    if (secret !== undefined) assertSecret(secret)
    assertNoSecretIn([id, body.label, body.url, at.url, headerName ?? ''], secret)
    const label = labelOf(body.label)
    // The contract refuses a secret or `local: true` without it.
    if (password !== undefined) await verifyPassword(request, password)
    const secretSealed =
      secret === undefined ? null : sealFor(request)({ id, origin: at.origin }, secret)
    const made = db.tx((sqlite) => {
      if (
        !insertMcpServer(sqlite, { id, label, ...at, local, auth, headerName, secretSealed }, now())
      )
        throw conflict('This ID is or was used by a server. Choose another.')
      return view(sqlite, rowOf(sqlite, id))
    })
    return reply.code(201).send(made)
  })

  app.patch(`${ROOT}/:id`, mutation, async (request) => {
    const id = idOf(request)
    const body = PatchMcpServerRequestSchema.parse(request.body)
    const before = rowOf(db.sqlite, id)
    if (isProgram(before) && Object.keys(body).some((key) => key !== 'label'))
      throw badRequest(422, 'This connector is a program: it has no address and no token.')
    if (body.secret !== undefined) assertSecret(body.secret)
    // What is wrong with the request is said before the password is asked about.
    if (!isProgram(before)) patched(before, body, () => '')
    if (body.password !== undefined) await verifyPassword(request, body.password)
    const moved = signIns?.flow.leaving(id)
    const answer = db.tx((sqlite) => {
      // Read again: the server may have changed while the password was checked.
      const row = rowOf(sqlite, id)
      if (body.secret !== undefined && body.url === undefined && row.origin !== before.origin)
        throw conflict('The address changed. Check it and enter the secret again.')
      if (isProgram(row)) {
        const label = labelOf(body.label ?? row.label)
        assertNoSecretIn([label])
        patchMcpServer(sqlite, { ...row, label }, now())
        return view(sqlite, rowOf(sqlite, id))
      }
      const next = patched(row, body, () => '')
      const tools = mcpToolsOf(sqlite, id).flatMap((tool) => [tool.name, tool.description])
      const texts = [next.label, next.url, body.url ?? '', next.headerName ?? '']
      if (body.secret !== undefined) assertNoSecretIn([id, ...texts, ...tools], body.secret)
      else assertNoSecretIn(texts, next.secretSealed === null ? null : secretOf(row))
      patchMcpServer(sqlite, patched(row, body, sealFor(request)), now())
      return view(sqlite, rowOf(sqlite, id))
    })
    moved?.()
    return answer
  })

  app.delete(`${ROOT}/:id`, mutation, async (request, reply) => {
    const id = idOf(request)
    const moved = signIns?.flow.leaving(id)
    db.tx((sqlite) => {
      rowOf(sqlite, id)
      removeMcpServer(sqlite, id, now())
    })
    moved?.()
    // Its row is gone, so nothing of it can start; its process may take a moment to end.
    void programs?.removed(id)
    return reply.code(204).send()
  })

  app.post(`${ROOT}/:id/test`, mutation, async (request) => {
    const id = idOf(request)
    TestMcpServerRequestSchema.parse(request.body ?? {})
    const row = rowOf(db.sqlite, id)
    if (isProgram(row)) return testProgram(id)
    let saved: Awaited<ReturnType<typeof listWithKey>>
    try {
      saved = await listWithKey({ db, net, now, keys }, row)
    } catch (error) {
      if (!(error instanceof McpError))
        throw new HttpError(
          502,
          'mcp_error',
          'Score couldn’t open the secret of this server. Enter it again.',
        )
      // Nobody signed in and no token was given: it may take a sign-in, and then the page offers one.
      const bare = error.code === 'token' && row.auth === 'none'
      if (bare && signInStateOf(db.sqlite, id) === null && (await signIns?.flow.offer(row)))
        return db.read((sqlite) => view(sqlite, rowOf(sqlite, id)))
      if (error.code === 'sign_in') {
        const again = signInStateOf(db.sqlite, id) === 'again'
        throw new HttpError(502, 'mcp_error', again ? 'Sign in again first.' : 'Sign in first.')
      }
      throw new HttpError(502, 'mcp_error', error.message)
    }
    if (saved.leftOut > 0) request.log.warn({ leftOut: saved.leftOut }, 'MCP tools left out')
    return db.read((sqlite) => {
      const current = rowOf(sqlite, id)
      if (!saved.stored) throw conflict('The server was changed meanwhile. Test it again.')
      return view(sqlite, current)
    })
  })

  app.put(`${ROOT}/:id/agents`, mutation, async (request) => {
    const id = idOf(request)
    const { agentIds } = PutMcpServerAgentsRequestSchema.parse(request.body)
    return db.tx((sqlite) => {
      const row = rowOf(sqlite, id)
      const agents = new Set(listScoreAgents(sqlite).map((agent) => agent.id))
      if (agentIds.some((agentId) => !agents.has(agentId)))
        throw badRequest(422, 'Only Score’s own agents can use this server.')
      setMcpAgents(sqlite, id, agentIds, now())
      return view(sqlite, row)
    })
  })

  // Takes something back, so it needs no password.
  app.delete(`${ROOT}/:id/answered/:question`, mutation, async (request) => {
    const id = idOf(request)
    const { question } = z.object({ question: z.string().min(1).max(64) }).parse(request.params)
    return db.tx((sqlite) => {
      const row = rowOf(sqlite, id)
      if (!forgetAnswered(sqlite, id, question))
        throw new HttpError(
          404,
          'not_found',
          'Couldn’t find that question. It may be removed already.',
        )
      return view(sqlite, row)
    })
  })

  app.put(`${ROOT}/:id/tools`, mutation, async (request) => {
    const id = idOf(request)
    const { tools, password } = RunMcpToolsRequestSchema.parse(request.body)
    rowOf(db.sqlite, id)
    await verifyPassword(request, password)
    return db.tx((sqlite) => {
      const row = rowOf(sqlite, id)
      const listed = new Set(
        mcpToolsOf(sqlite, id).flatMap((tool) =>
          tool.gone ? [] : [JSON.stringify([tool.name, tool.digest])],
        ),
      )
      // Looked at before anything is written: all of them, or none.
      if (tools.some(({ name, digest }) => !listed.has(JSON.stringify([name, digest]))))
        throw conflict('Some of these tools changed. Look at them again.', view(sqlite, row))
      for (const { name, digest } of tools)
        setMcpToolLevel(sqlite, { serverId: id, name, digest }, 'run', now())
      return view(sqlite, row)
    })
  })

  // Not `:name`: the router refuses a parameter over 100 characters, and a tool's name may have 128.
  app.put(`${ROOT}/:id/tools/*`, mutation, async (request) => {
    const id = idOf(request)
    const { '*': name } = z.object({ '*': z.string() }).parse(request.params)
    const { level, digest, password } = PutMcpToolLevelRequestSchema.parse(request.body)
    const toolOf = (sqlite: DatabaseSync): McpTool => {
      rowOf(sqlite, id)
      const tool = mcpToolsOf(sqlite, id).find((one) => one.name === name)
      if (!tool) throw new HttpError(404, 'not_found', 'Couldn’t find that tool.')
      return McpToolSchema.parse(shownTool(tool))
    }
    toolOf(db.sqlite)
    if (password !== undefined) await verifyPassword(request, password)
    return db.tx((sqlite) => {
      const current = toolOf(sqlite)
      if (!setMcpToolLevel(sqlite, { serverId: id, name, digest }, level, now()))
        throw conflict('This tool changed. Look at it again.', current)
      return toolOf(sqlite)
    })
  })
}
