import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import type { OpenSandbox } from './cleanup.ts'
import type { SandboxStore } from './docker-run.ts'

const OpenRow = z.object({
  id: z.string(),
  container_id: z.string(),
})
const Owner = z.union([
  z.object({ run_id: z.string(), agent_id: z.string() }),
  z.object({ code_command_id: z.string() }),
])

export interface DockerSandboxStore extends SandboxStore {
  /** Containers that aren't known to be gone. */
  open(): OpenSandbox[]
  /** The agents of every open row, local sandboxes too: they take no turn. A person's command has none. */
  openAgents(): Set<string>
}

/** `score_sandboxes`: a row from before the start of a container until Docker says it is gone. */
export function createSandboxStore(db: ScoreDb, now: () => number): DockerSandboxStore {
  const at = () => new Date(now()).toISOString()
  return {
    made({ id, runId, agentId, codeCommandId, containerId }) {
      db.durableTx((sqlite) => {
        sqlite
          .prepare(
            `INSERT INTO score_sandboxes (id, run_id, agent_id, code_command_id, kind, container_id, created_at)
             VALUES (?, ?, ?, ?, 'docker', ?, ?)`,
          )
          .run(id, runId ?? null, agentId ?? null, codeCommandId ?? null, containerId, at())
      })
    },
    gone(id) {
      db.tx((sqlite) => {
        sqlite
          .prepare('UPDATE score_sandboxes SET gone_at = ? WHERE id = ? AND gone_at IS NULL')
          .run(at(), id)
      })
    },
    open: () =>
      db.sqlite
        .prepare(
          `SELECT id, run_id, agent_id, code_command_id, container_id FROM score_sandboxes
           WHERE gone_at IS NULL AND kind = 'docker' ORDER BY created_at, id`,
        )
        .all()
        .map((row) => {
          const { id, container_id: containerId } = OpenRow.parse(row)
          const owner = Owner.parse(row)
          return 'run_id' in owner
            ? { id, runId: owner.run_id, agentId: owner.agent_id, containerId }
            : { id, codeCommandId: owner.code_command_id, containerId }
        }),
    openAgents: () =>
      new Set(
        db.sqlite
          .prepare(
            'SELECT DISTINCT agent_id FROM score_sandboxes WHERE gone_at IS NULL AND agent_id IS NOT NULL',
          )
          .all()
          .map((row) => z.string().parse(row.agent_id)),
      ),
  }
}
