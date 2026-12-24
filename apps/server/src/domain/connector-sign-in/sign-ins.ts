import { randomUUID } from 'node:crypto'
import type { Sealer } from '../../auth/sealing.ts'
import type { ScoreDb } from '../../db/index.ts'
import type { Ingest } from '../../hub/ingest.ts'
import type { PinnedDeps } from '../../net/pinned-client.ts'
import { listMcpServerRows, type McpSecrets } from '../mcp-servers/store.ts'
import { createSignInFlow } from './flow.ts'
import { createConnectorKeys } from './keys.ts'
import { learnSecrets, signInSeals } from './seals.ts'

/** The sign-ins of connectors, joined: what begins and ends one, and what keeps it going (RT.R3-10). */
export function createSignIns({
  db,
  secrets,
  sealer,
  ingest,
  net,
  now,
  onError,
}: {
  db: ScoreDb
  secrets: Pick<McpSecrets, 'open'>
  sealer(this: void): Sealer
  ingest: Pick<Ingest, 'submit'>
  net?: PinnedDeps | undefined
  now(this: void): number
  onError(this: void, error: unknown): void
}) {
  const seals = signInSeals(sealer)
  const changed = (ids: readonly string[]) => {
    if (ids.length === 0) return
    ingest
      .submit({
        source: 'connectors',
        identity: randomUUID(),
        apply: () => ids.map((id) => ({ type: 'connector.updated' as const, data: { id } })),
      })
      .catch(onError)
  }
  const parts = { db, seals, now, net, changed }
  const keys = createConnectorKeys({ ...parts, secrets })
  const flow = createSignInFlow(parts)
  // Before the first request, log line or event of an agent.
  learnSecrets(db.sqlite, seals, listMcpServerRows(db.sqlite))
  return {
    keys,
    flow,
    start: keys.start,
    async stop(): Promise<void> {
      await Promise.all([keys.stop(), flow.settled()])
    },
  }
}
export type SignIns = ReturnType<typeof createSignIns>
