import {
  StreamEventSchema,
  StreamHelloSchema,
  StreamResetSchema,
  type SystemStatus,
} from '@score/contract'
import type { ServerResponse } from 'node:http'
import { setImmediate } from 'node:timers/promises'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { eventFrame, type Fanout, type FrameOf } from './fanout.ts'
import { retainEvents } from './retention.ts'
import { snapshot } from './snapshot.ts'

const FloorRowSchema = z.object({ seq: z.int().positive().nullable() })
const EventRowSchema = z.object({
  seq: z.int().positive(),
  ts: z.string(),
  type: z.string(),
  data: z.string(),
})

/** The words of a stream for somebody else than Score's own pages. */
export interface StreamWords {
  hello(this: void, at: { epoch: string; head: number }): string
  event: FrameOf
  /** `from`: where the listener goes on. */
  reset(this: void, reason: 'epoch' | 'future_cursor' | 'pruned', from: number): string
  /** `seq`: up to where it has everything. */
  heartbeat(this: void, seq: number): string
  /** Said once, when the listener has everything up to `seq`. */
  caughtUp?(this: void, seq: number): string
}

interface AnyStreamOptions {
  db: ScoreDb
  fanout: Fanout
  getEpoch(): string
  heartbeatMs?: number
  logError(error: unknown): void
}
/** The stream of Score's own pages. */
export interface PageStreamOptions extends AnyStreamOptions {
  getSystemStatus(): SystemStatus
}
export type StreamOptions = PageStreamOptions | (AnyStreamOptions & { words: StreamWords })

const pageWords = ({ getSystemStatus }: PageStreamOptions): StreamWords => ({
  hello({ epoch, head }) {
    const system = getSystemStatus()
    const hello = StreamHelloSchema.parse({
      type: 'stream.hello',
      data: { epoch, headSeq: head, mode: system.mode, system },
    })
    return `event: stream.hello\ndata: ${JSON.stringify(hello)}\n\n`
  },
  event: eventFrame,
  reset(reason) {
    const reset = StreamResetSchema.parse({ type: 'stream.reset', data: { reason } })
    return `event: stream.reset\ndata: ${JSON.stringify(reset)}\n\n`
  },
  heartbeat: () => ': hb\n\n',
})

export async function serveStream(
  raw: ServerResponse,
  { cursor, epoch }: { cursor?: number; epoch?: string },
  options: StreamOptions,
): Promise<void> {
  const { db, fanout, getEpoch, heartbeatMs = 15_000, logError } = options
  const words = 'words' in options ? options.words : pageWords(options)
  const subscriber = fanout.subscribe(raw, words.event)
  const retention = retainEvents(db)
  let heartbeat: NodeJS.Timeout | undefined
  const cleanup = () => {
    clearInterval(heartbeat)
    retention.release()
  }
  raw.once('close', cleanup)
  try {
    const fence = snapshot(db, (sqlite) => ({
      floor: FloorRowSchema.parse(sqlite.prepare('SELECT min(seq) AS seq FROM events').get()).seq,
      epoch: getEpoch(),
    }))
    const head = fence.asOfSeq
    const floor = fence.data.floor ?? head + 1
    subscriber.write(words.hello({ epoch: fence.data.epoch, head }))
    if (!subscriber.closed) {
      heartbeat = setInterval(() => subscriber.write(words.heartbeat(subscriber.seq)), heartbeatMs)
      heartbeat.unref()
    }
    const reason =
      cursor === undefined
        ? undefined
        : epoch !== fence.data.epoch
          ? 'epoch'
          : cursor > head
            ? 'future_cursor'
            : cursor < floor - 1
              ? 'pruned'
              : undefined
    if (reason) {
      subscriber.write(words.reset(reason, head))
    } else if (cursor !== undefined) {
      let after = cursor
      retention.advance(after)
      const page = db.sqlite.prepare(
        'SELECT seq, ts, type, data FROM events WHERE seq > ? AND seq <= ? ORDER BY seq LIMIT 500',
      )
      while (!subscriber.closed && after < head) {
        const rows = page.all(after, head)
        if (rows.length === 0) break
        for (const row of rows) {
          if (subscriber.closed) break
          const stored = EventRowSchema.parse(row)
          if (Buffer.byteLength(stored.data) + 256 > fanout.maxFrameBytes) {
            // Too big to ever send: make the client resync instead of retrying the same event forever.
            subscriber.write(words.reset('pruned', stored.seq))
            after = stored.seq
            continue
          }
          const event = StreamEventSchema.parse({ ...stored, data: JSON.parse(stored.data) })
          const frame = words.event(event)
          if (frame !== null) subscriber.write(frame)
          after = event.seq
          await subscriber.writable()
        }
        retention.advance(after)
        // Give producers and sockets a turn between bounded replay pages.
        await setImmediate()
      }
    }
    subscriber.release(head)
    if (words.caughtUp && !subscriber.closed) subscriber.write(words.caughtUp(subscriber.seq))
  } catch (error) {
    logError(error)
    subscriber.close()
  } finally {
    retention.release()
    if (subscriber.closed) {
      cleanup()
      raw.off('close', cleanup)
    }
  }
}
