import { z } from 'zod'
import { AgentOperationSchema, type AgentOperation } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import { jobsOf } from './repeating/store.ts'
import {
  installProfileOperationMethods,
  type ProfileOperationsPublicMethods,
} from './profiles-runtime.ts'
import { OperationRow } from './profiles-support.ts'
import type { ProfileImportStore } from './profile-imports.ts'

const SHOWN_JOBS = 5

const ProfileOperationsCore = class ProfileOperations {
  private readonly flights = new Map<string, Promise<void>>()
  private closed = false
  constructor(
    private readonly db: ScoreDb,
    private readonly ingest: Ingest,
    private readonly port: EnginePort,
    private readonly clock = Date.now,
    private readonly imports?: ProfileImportStore,
  ) {}

  get(id: string): AgentOperation {
    const row = this.db.sqlite.prepare('SELECT * FROM profile_operations WHERE id = ?').get(id)
    if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that operation.')
    return AgentOperationSchema.parse(JSON.parse(OperationRow.parse(row).operation))
  }
  private pending(name: string) {
    const count = (sql: string) =>
      z.object({ count: z.int().nonnegative() }).parse(this.db.sqlite.prepare(sql).get(name)).count
    return {
      activeRuns: count(
        `SELECT (SELECT count(*) FROM runs WHERE profile = ? AND status IN ('queued','running','waiting_for_approval')) + (SELECT count(*) FROM command_intents WHERE kind = 'start_run' AND json_extract(payload, '$.profile') = ?1 AND state IN ('pending','sent','unknown')) AS count`,
      ),
      queuedTurns: count(
        "SELECT count(*) AS count FROM message_runs WHERE agent_id = ? AND state IN ('pending','active')",
      ),
      pendingApprovals: count(
        "SELECT count(*) AS count FROM approvals WHERE profile = ? AND status = 'pending'",
      ),
      assignments: count(
        `SELECT count(*) AS count FROM task_projections WHERE (json_extract(detail, '$.assignee') = ? OR json_extract(detail, '$.reviewer') = ?1) AND json_extract(detail, '$."hermesStatus"') NOT IN ('done', 'archived')`,
      ),
      disposition: [
        'Active work must finish first. Remove room membership and lead selection; keep history with removed attribution.',
        ...this.jobsLeft(name),
      ].join(' '),
    }
  }
  /** Score's own jobs of the agent. `retire` turns them off; they stay in the list with that reason. */
  private jobsLeft(name: string): string[] {
    const titles = jobsOf(this.db.sqlite, name)
      .filter((job) => job.enabled)
      .map((job) => `“${job.title}”`)
    if (!titles.length) return []
    const more = titles.length > SHOWN_JOBS ? ` and ${titles.length - SHOWN_JOBS} more` : ''
    return [`Turn off its repeating jobs: ${titles.slice(0, SHOWN_JOBS).join(', ')}${more}.`]
  }
}

installProfileOperationMethods(ProfileOperationsCore.prototype)

export type ProfileOperations = InstanceType<typeof ProfileOperationsCore> &
  ProfileOperationsPublicMethods

type ProfileOperationsConstructor = {
  new (
    db: ScoreDb,
    ingest: Ingest,
    port: EnginePort,
    clock?: () => number,
    imports?: ProfileImportStore,
  ): ProfileOperations
  readonly prototype: ProfileOperations
}

export const ProfileOperations = ProfileOperationsCore as unknown as ProfileOperationsConstructor
