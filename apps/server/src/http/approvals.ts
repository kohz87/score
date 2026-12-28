import { ApprovalChoiceSchema, isPhone, ListAnswerSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requestIdempotency } from './idempotency.ts'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import { HttpError } from '../errors.ts'
import { snapshot } from '../hub/snapshot.ts'
import { decideApproval, type DecideApprovalDeps } from '../domain/approval-decision.ts'
import { addFromCard } from '../runtimes/coding/long-work/list-store.ts'
import { sessionKey } from './session.ts'
import { ApprovalRowSchema, approvalView, readApprovalRow } from '../domain/approval-store.ts'

const CursorSchema = z.tuple([z.iso.datetime(), z.string().min(1)])
const QuerySchema = z.object({
  status: z.enum(['pending', 'all']).default('pending'),
  agent: z.string().min(1).max(64).optional(),
  cursor: z
    .string()
    .max(1024)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
})
const DecisionSchema = z
  .object({
    choice: ApprovalChoiceSchema,
    note: z.string().max(500).optional(),
    ...ListAnswerSchema.shape,
    /** Yes, and from now on without asking: exactly this goes on the agent's list (decision 245). */
    forAgent: z.literal(true).optional(),
    /** With `remember` or `forAgent`, as for a tool that runs without asking. */
    password: z.string().min(1).max(1024).optional(),
  })
  .refine(({ remember, forAgent, password }) => !(remember || forAgent) || password !== undefined, {
    path: ['password'],
  })
  .refine(({ choice, forAgent }) => !forAgent || choice === 'once', { path: ['forAgent'] })
const holdsPassword = (body: unknown) =>
  typeof body === 'object' && body !== null && Object.hasOwn(body, 'password')

export function registerApprovalRoutes(
  app: FastifyInstance,
  deps: DecideApprovalDeps & {
    /** Left out: nothing can be answered for good. */
    security?: (() => Pick<SecurityPassword, 'verify'> | undefined) | undefined
  },
): void {
  const { db, disabled, clock = Date.now } = deps
  app.get('/api/approvals', async (request) => {
    const query = QuerySchema.parse(request.query)
    let cursor: z.infer<typeof CursorSchema> | undefined
    if (query.cursor) {
      try {
        cursor = CursorSchema.parse(
          JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')),
        )
      } catch {
        throw new HttpError(
          400,
          'validation_error',
          'Couldn’t continue the list from there. Reload and try again.',
        )
      }
    }
    const result = snapshot(db, (sqlite) => {
      const rows = z.array(ApprovalRowSchema).parse(
        sqlite
          .prepare(
            `SELECT * FROM approvals WHERE visible = 1
        AND (? = 'all' OR phase IN ('guardian_evaluating','human_pending')) AND (? IS NULL OR profile = ?)
        AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT 51`,
          )
          .all(
            query.status,
            query.agent ?? null,
            query.agent ?? null,
            cursor?.[0] ?? null,
            cursor?.[0] ?? null,
            cursor?.[0] ?? null,
            cursor?.[1] ?? null,
          ),
      )
      const page = rows.slice(0, 50)
      const last = page.at(-1)
      return {
        items: page.map((row) => approvalView(sqlite, row, { now: clock(), disabled: disabled() })),
        nextCursor:
          rows.length > 50 && last
            ? Buffer.from(JSON.stringify([last.created_at, last.id])).toString('base64url')
            : null,
      }
    })
    return { asOfSeq: result.asOfSeq, ...result.data }
  })
  app.get('/api/approvals/:approvalId', async (request) => {
    const { approvalId } = z
      .object({ approvalId: z.string().min(1).max(256) })
      .parse(request.params)
    const found = snapshot(db, (sqlite) => {
      const row = readApprovalRow(sqlite, approvalId)
      return row?.visible ? approvalView(sqlite, row, { now: clock(), disabled: disabled() }) : null
    }).data
    if (!found) throw new HttpError(404, 'not_found', 'Couldn’t find that approval.')
    return found
  })
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: holdsPassword })
  app.post(
    '/api/approvals/:approvalId/decision',
    { preHandler: [humanGuard(app.pairing), receipts.preHandler], onSend: receipts.onSend },
    async (request, reply) => {
      const { approvalId } = z
        .object({ approvalId: z.string().min(1).max(256) })
        .parse(request.params)
      const body = DecisionSchema.safeParse(request.body)
      if (!body.success)
        throw new HttpError(400, 'validation_error', 'That isn’t a valid decision.')
      const { choice, note, password, forAgent, ...list } = body.data
      if (list.remember || forAgent) {
        if (isPhone(request.headers['user-agent']))
          throw new HttpError(403, 'forbidden', 'What counts for good is answered at a computer.')
        const security = deps.security?.()
        if (!security) throw new HttpError(501, 'unsupported', 'This can’t be kept here.')
        await security.verify(password, sessionKey(request.headers.cookie))
      }
      const result = await decideApproval(
        deps,
        { approvalId, choice, note, list },
        (sqlite, card, now) => {
          if (forAgent) addFromCard(sqlite, card, now)
        },
      )
      return reply.code(202).send(result)
    },
  )
}
