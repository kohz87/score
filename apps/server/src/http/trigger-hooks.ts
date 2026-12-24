import { randomUUID } from 'node:crypto'
import { TRIGGER_LIMITS, TriggerWorkStateSchema } from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { HOOK_PATH, HOOK_WORK_PATH } from '../auth/remote.ts'
import type { Sealer } from '../auth/sealing.ts'
import type { ScoreDb } from '../db/index.ts'
import { receiveCall, verifyCall, type CallResult } from '../domain/triggers/triggers.ts'
import { workState } from '../domain/triggers/work-state.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { RateLimiter } from '../shares/rate-limit.ts'

// What an outside app calls (PLAN 11.1d, contract "Triggers"): `POST /hooks/<id>`, and since RT.U3-16
// `GET /hooks/<id>/work/<workId>` to ask how its work is doing. In remote mode these two are public; a signature made with
// the trigger's secret is what lets a request in.

const CallParams = z.object({ triggerId: z.string().min(1).max(64) })
const WorkParams = CallParams.extend({ workId: z.string().min(1).max(200) })

export function registerTriggerHooks(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    seal: Sealer
    /** Starts the turn the call queued. */
    redispatch: () => void
    clock: () => number
  },
): void {
  const { db, ingest, seal, redispatch, clock } = deps

  /**
   * One counted way in. Verified requests have their trigger's budget; failed ones are counted per caller, so a stranger who
   * knows a trigger's address can't use up the real sender's budget.
   */
  function door(perMinute: number) {
    const limiter = new RateLimiter(perMinute, 60_000, clock)
    const failures = new RateLimiter(perMinute, 60_000, clock)
    /** Throws the answer unless `raw` was signed with the trigger's secret just now. Answers with the signed headers. */
    return (request: FastifyRequest, triggerId: string, raw: string) => {
      const header = (name: string) => {
        const value = request.headers[name]
        return typeof value === 'string' ? value : undefined
      }
      const signed = {
        id: header('webhook-id'),
        timestamp: header('webhook-timestamp'),
        signature: header('webhook-signature'),
      }
      try {
        db.read((sqlite) => verifyCall(sqlite, seal, triggerId, signed, raw, clock()))
      } catch (error) {
        // Calls to trigger ids that don't exist share one bucket per address: spraying fresh random ids gets no fresh
        // budget (and keeps the limiter's map small). A known trigger's failures stay per caller and trigger.
        const unknown = error instanceof HttpError && error.status === 404
        const caller = unknown ? `${request.ip}:unknown` : `${request.ip}:${triggerId}`
        if (!failures.allow(caller))
          throw new HttpError(429, 'rate_limited', 'Too many failed calls. Try again in a minute.')
        throw error
      }
      if (!limiter.allow(triggerId))
        throw new HttpError(
          429,
          'rate_limited',
          'Too many calls to this trigger. Try again in a minute.',
        )
      return signed
    }
  }
  const call = door(TRIGGER_LIMITS.callsPerMinute)
  // Counted apart, so that asking never uses up calls.
  const ask = door(TRIGGER_LIMITS.asksPerMinute)

  // The raw body is what is signed: parsed here as text, checked, then read as JSON.
  void app.register(async (hooks) => {
    hooks.removeAllContentTypeParsers()
    hooks.addContentTypeParser(
      '*',
      { parseAs: 'string', bodyLimit: TRIGGER_LIMITS.bodyBytes },
      (_request, body, done) => done(null, body),
    )
    hooks.post('/hooks/:triggerId', async (request, reply) => {
      const { triggerId } = CallParams.parse(request.params)
      // A malformed id is answered before any lookup or queue.
      if (!HOOK_PATH.test(`/hooks/${triggerId}`))
        throw new HttpError(404, 'not_found', 'No such trigger.')
      const type = String(request.headers['content-type'] ?? '')
      if (!/^application\/(?:[\w.+-]+\+)?json\b/i.test(type))
        throw new HttpError(
          415,
          'not_json',
          'The body must be JSON (Content-Type: application/json).',
        )
      const raw = typeof request.body === 'string' ? request.body : ''
      // Checked before anything is queued.
      const signed = call(request, triggerId, raw)
      let answer: CallResult | undefined
      await ingest.submit({
        source: 'triggers',
        identity: randomUUID(),
        apply: ({ sqlite }) => {
          const taken = receiveCall(sqlite, seal, triggerId, signed, raw, clock())
          answer = taken.result
          return taken.drafts
        },
      })
      // 3.28.0: a call into a room whose job is running waits as Next up (202) and starts when that job ends.
      // An older waiting call may have started in the same transaction, so a new call always dispatches (review).
      if (!answer?.repeated) redispatch()
      if (answer?.status === 202)
        return reply.code(202).send({ ok: true, queued: true, queueId: answer.queueId })
      return reply.code(200).send({ ok: true, jobId: answer?.jobId })
    })

    hooks.get(
      '/hooks/:triggerId/work/:workId',
      { exposeHeadRoute: false },
      async (request, reply) => {
        void reply.header('cache-control', 'no-store')
        const { triggerId, workId } = WorkParams.parse(request.params)
        if (!HOOK_PATH.test(`/hooks/${triggerId}`))
          throw new HttpError(404, 'not_found', 'No such trigger.')
        const path = `/hooks/${triggerId}/work/${workId}`
        ask(request, triggerId, `GET ${path}`)
        const state = HOOK_WORK_PATH.test(path)
          ? db.read((sqlite) => workState(sqlite, triggerId, workId))
          : null
        // One answer for work that never was, was deleted, or is another trigger's.
        if (state === null) throw new HttpError(404, 'not_found', 'No such work.')
        return TriggerWorkStateSchema.parse({ state })
      },
    )
  })
}
