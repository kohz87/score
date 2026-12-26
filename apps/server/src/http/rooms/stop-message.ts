import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { assertRoomFree } from '../../domain/orchestration/ownership.ts'
import { stopReply } from '../../domain/exchanges/exchange-stops.ts'
import type { RoomRouteDeps } from './context.ts'

/** Ends the run that writes this reply, and what it would have handed on. */
export async function stopMessage(
  { db, ingest, port, routing }: Pick<RoomRouteDeps, 'db' | 'ingest' | 'port' | 'routing'>,
  roomId: string,
  messageId: string,
  /** Whether they may still do it, asked in the transaction that stores the stop. */
  still?: (sqlite: DatabaseSync) => void,
): Promise<void> {
  db.read((sqlite) => assertRoomFree(sqlite, roomId, 'message.stop'))
  let running: { agentId: string; runId: string }[] = []
  // Stored before any engine hears of it: a reply that completes meanwhile hands nothing on.
  await ingest.submit({
    source: 'rooms',
    identity: randomUUID(),
    apply: ({ sqlite, now }) => {
      still?.(sqlite)
      const stopped = stopReply(sqlite, { roomId, messageId }, now)
      running = stopped.running
      return stopped.drafts
    },
  })
  const answers = await Promise.allSettled(
    running.map(async (run) => port.engines.engineOfRun(run.runId, run.agentId).stopRun(run)),
  )
  routing.kick()
  const failed = answers.find((answer) => answer.status === 'rejected')
  if (failed) throw failed.reason
}
