import { randomUUID } from 'node:crypto'
import { JobSchema, RoomQueueResponseSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { Troubles } from '../db/row-by-row.ts'
import { endJob } from '../domain/exchanges/decisions.ts'
import { jobDeleted } from '../domain/exchanges/job-life.ts'
import { jobFromRow, jobRow } from '../domain/exchanges/store.ts'
import type { Orchestrator } from '../domain/orchestration/executor.ts'
import { roomRow } from '../domain/rooms.ts'
import {
  canStartQueued,
  hasQueued,
  listQueue,
  queuedRooms,
  skipQueued,
  startQueued,
} from '../domain/work/queue.ts'
import { heldBy } from '../domain/work/holds-line.ts'
import { onChatReopened } from '../domain/work/reopened.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'
import { requestIdempotency } from './idempotency.ts'

// 3.28.0 (decision 164, contract "One job per chat"): a group chat's Stop job, and its queue of trigger calls that wait
// for the running job to end (Next up).

/** How often a call that waits for the end of an execution hold looks again. The hold itself tells nobody. */
const HELD_MS = 1_000
/**
 * How often every room with a waiting call is looked at. Nobody tells that a lead became ready, for one, and a wake that was
 * lost is made up for.
 */
export const QUEUE_TICK_MS = 30_000

export function registerOneJobRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    port: EnginePort
    /** Starts the lead turns a started queue item reserved. */
    dispatch: () => void
    orchestrator?: Orchestrator
    clock?: () => number
  },
): void {
  const { db, ingest, port, dispatch, orchestrator } = deps
  const receipts = requestIdempotency(db, deps.clock)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  const JobParams = z.object({ jobId: z.string().min(1).max(64) })
  const RoomParams = z.object({ roomId: z.string().min(1).max(256) })
  const QueueParams = RoomParams.extend({ itemId: z.string().min(1).max(64) })

  /** A run's job ends with its run: the run is stopped first (its own fence and drain), then the job closes. */
  async function stopRecipe(jobId: string) {
    const row = db.read((sqlite) => jobRow(sqlite, jobId))
    // Refused before anything stops: a deleted job, or the room's own thread (review).
    if (!row || db.read((sqlite) => jobDeleted(sqlite, jobId)))
      throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
    if (row.is_default)
      throw new HttpError(
        409,
        'conflict',
        'The room’s own thread follows the room: rename or delete the room instead.',
      )
    if (!orchestrator || !row.recipe_ref || !row.recipe_kind || row.state === 'closed') return
    try {
      if (row.recipe_kind === 'workflow') await orchestrator.wfStop(row.recipe_ref)
      else await orchestrator.stop(row.recipe_ref)
    } catch (error) {
      // A run that already ended (or is gone) has nothing left to stop; the job still closes.
      if (!(error instanceof HttpError) || ![404, 409].includes(error.status)) throw error
    }
  }

  const troubles = new Troubles((error) =>
    app.log.error({ err: error }, 'A call in Next up can’t be read'),
  )
  const hold = () => port.executionHold?.() ?? null
  /** Rooms that got free while Score held all agent work. */
  const held = new Set<string>()
  const heldTimer = setInterval(() => {
    if (held.size === 0 || hold() !== null) return
    const rooms = [...held]
    held.clear()
    void startNext(rooms)
  }, HELD_MS)
  heldTimer.unref()
  const startAll = () => void startNext(db.read(queuedRooms))
  const tick = setInterval(startAll, QUEUE_TICK_MS)
  tick.unref()

  /**
   * Starts the oldest waiting call of each room that no longer has a job running, then its lead's turn. One room's
   * failure doesn't stop the others; its call stays first and is tried again at the next job end or call (review).
   */
  async function startNext(roomIds: Iterable<string>) {
    let started = false
    for (const roomId of new Set(roomIds)) {
      try {
        if (!db.read((sqlite) => hasQueued(sqlite, roomId))) continue
        if (hold() !== null) {
          held.add(roomId)
          continue
        }
        // Nothing is written for a room that the tick finds busy, archived or being rewound.
        if (!db.read((sqlite) => canStartQueued(sqlite, roomId, {}, troubles))) continue
        await ingest.submit({
          source: 'triggers',
          identity: randomUUID(),
          apply: ({ sqlite, now }) => {
            const next = startQueued(sqlite, roomId, now, { hold: hold() })
            started ||= next.started
            return next.drafts
          },
        })
      } catch (error) {
        // A lead that isn't ready yet: said once a tick, that would fill the log.
        const level = error instanceof HttpError ? 'debug' : 'error'
        app.log[level]({ err: error, roomId }, 'Starting the next queued call failed')
      }
    }
    if (started) dispatch()
  }

  // At start: a job that ended while Score was down left its room's queue waiting (review).
  app.addHook('onReady', async () => startAll())

  // A job that ends by any path (Stop job, Close, Delete, its run ending, Done) frees its chat for the next call, and so does a
  // call that broke off, which stays open. Whether the chat is free is read there; a chat without a waiting call costs one read.
  const stopListening = ingest.onCommitted((events) => {
    const freed: string[] = []
    for (const event of events) {
      if (event.type === 'job.deleted' || event.type === 'job.upserted')
        freed.push(event.data.roomId)
    }
    if (freed.length > 0) void startNext(freed)
  })
  // A chat that was being rewound, or archived, takes calls again: no job of it may be left to end.
  const stopReopened = onChatReopened((roomId) => void startNext([roomId]))
  app.addHook('onClose', async () => {
    stopListening()
    stopReopened()
    clearInterval(heldTimer)
    clearInterval(tick)
  })

  app.post('/api/jobs/:jobId/end', mutation, async (request) => {
    const { jobId } = JobParams.parse(request.params)
    await stopRecipe(jobId)
    let running: { agentId: string; runId: string }[] = []
    await ingest.submit({
      source: 'rooms',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => {
        const ended = endJob(sqlite, jobId, now)
        running = ended.running
        return ended.drafts
      },
    })
    // A run that won't stop is reported by its own completion; the job is already closed.
    await Promise.allSettled(
      running.map(async (run) => port.engines.engineOfRun(run.runId, run.agentId).stopRun(run)),
    )
    dispatch()
    return JobSchema.parse(
      db.read((sqlite) => {
        const row = jobRow(sqlite, jobId)
        if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
        return jobFromRow(sqlite, row)
      }),
    )
  })

  app.get('/api/rooms/:roomId/queue', async (request) => {
    const { roomId } = RoomParams.parse(request.params)
    const result = snapshot(db, (sqlite) => {
      roomRow(sqlite, roomId)
      const items = listQueue(sqlite, roomId)
      return { items, heldBy: items.length ? heldBy(sqlite, roomId) : [] }
    })
    return RoomQueueResponseSchema.parse({ asOfSeq: result.asOfSeq, ...result.data })
  })

  app.delete('/api/rooms/:roomId/queue/:itemId', mutation, async (request, reply) => {
    const { roomId, itemId } = QueueParams.parse(request.params)
    await ingest.submit({
      source: 'rooms',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => skipQueued(sqlite, roomId, itemId, now),
    })
    return reply.code(204).send()
  })
}
