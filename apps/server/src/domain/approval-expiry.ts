import { randomUUID } from 'node:crypto'
import type { ScoreDb } from '../db/index.ts'
import type { Troubles } from '../db/row-by-row.ts'
import type { Ingest } from '../hub/ingest.ts'
import { expireApprovals, someExpired } from './approvals.ts'

export async function sweepExpiredApprovals(
  db: ScoreDb,
  ingest: Pick<Ingest, 'submit'>,
  clock = Date.now,
  troubles?: Troubles,
): Promise<void> {
  const at = new Date(clock()).toISOString()
  if (!someExpired(db.sqlite, at, troubles)) return
  await ingest.submit({
    source: 'approval-expiry',
    identity: randomUUID(),
    apply: ({ sqlite }) => expireApprovals(sqlite, at, troubles),
  })
}
