import {
  ApproveProgramRequestSchema,
  CreateProgramRequestSchema,
  FetchProgramRequestSchema,
  PutProgramRequestSchema,
  type McpServer,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import { ProgramRefusal, type ConnectorPrograms } from '../connector-programs/programs.ts'
import type { ScoreDb } from '../db/index.ts'
import { mcpServerRow } from '../domain/mcp-servers/store.ts'
import { HttpError } from '../errors.ts'
import { McpError } from '../net/mcp-client.ts'
import { assertNoSecretIn, labelOf, mcpServerView } from './mcp-server-view.ts'
import { sessionKey } from './session.ts'

const Params = z.object({ id: z.string().min(1).max(64) })
const notFound = () => new HttpError(404, 'not_found', 'Couldn’t find that connector.')
/** Shorter ones are words, and hiding a word would refuse every command that has it. */
const SECRET_MIN = 8

/**
 * Connectors that are programs on this computer (contract section 24): only a paired browser gets here, never an agent, and a
 * program is stored, changed and approved only with the security password. Nothing here is kept for a repeat of a request.
 */
export function registerConnectorProgramRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    programs: ConnectorPrograms
    security: Pick<SecurityPassword, 'verify'> | undefined
  },
): void {
  const { db, programs, security } = deps
  const mutation = {
    onRequest: async (_: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'no-store')
    },
    preHandler: [humanGuard(app.pairing)],
  }
  const idOf = (request: FastifyRequest): string => {
    const { id } = Params.parse(request.params)
    if (!db.read((sqlite) => programs.view(sqlite, id))) throw notFound()
    return id
  }
  const shown = (id: string): McpServer =>
    db.read((sqlite) => {
      const row = mcpServerRow(sqlite, id)
      if (!row) throw notFound()
      return mcpServerView(sqlite, row, programs)
    })
  async function verify(request: FastifyRequest, password: string): Promise<void> {
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
  }
  async function saying(id: string, work: () => Promise<void> | void): Promise<McpServer> {
    try {
      await work()
    } catch (error) {
      if (error instanceof ProgramRefusal) {
        const { kind, message } = error
        if (kind === 'gone') throw notFound()
        if (kind === 'words') throw new HttpError(422, 'bad_program', message)
        throw new HttpError(409, 'conflict', message, kind === 'other' ? shown(id) : undefined)
      }
      if (error instanceof McpError) throw new HttpError(502, 'mcp_error', error.message)
      throw error
    }
    return shown(id)
  }
  /** Everybody who may look sees the words, so no value may stand in them. */
  function assertClean(texts: readonly string[], values: readonly (string | undefined)[]): void {
    assertNoSecretIn(texts)
    for (const value of values)
      if (value !== undefined && value.length >= SECRET_MIN) assertNoSecretIn(texts, value)
  }

  app.post('/api/mcp-servers/programs', mutation, async (request, reply) => {
    const { password, ...body } = CreateProgramRequestSchema.parse(request.body)
    const label = labelOf(body.label)
    const values = body.env.map(({ value }) => value)
    assertClean([body.id, label, body.command, ...body.args], values)
    await verify(request, password)
    const made = await saying(body.id, () => programs.create({ ...body, label }))
    return reply.code(201).send(made)
  })

  app.put('/api/mcp-servers/:id/program', mutation, async (request) => {
    const id = idOf(request)
    const { password, ...body } = PutProgramRequestSchema.parse(request.body)
    const values = [...body.env.map(({ value }) => value), ...programs.secrets(id)]
    assertClean([body.command, ...body.args], values)
    await verify(request, password)
    return saying(id, () => programs.change(id, body))
  })

  app.post('/api/mcp-servers/:id/program/fetch', mutation, async (request) => {
    const id = idOf(request)
    const { digest } = FetchProgramRequestSchema.parse(request.body)
    return saying(id, () => programs.fetch(id, digest))
  })

  app.post('/api/mcp-servers/:id/program/approve', mutation, async (request) => {
    const id = idOf(request)
    const { digest, password, keep } = ApproveProgramRequestSchema.parse(request.body)
    await verify(request, password)
    return saying(id, () => programs.approve(id, digest, keep))
  })
}
