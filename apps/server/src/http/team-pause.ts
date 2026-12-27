import { TaskDetailSchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { appsHeld } from '../apps/store.ts'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import type { Orchestrator } from '../domain/orchestration/executor.ts'
import { ownerOfBrief } from '../domain/orchestration/ownership.ts'
import { emitBriefChange, listBriefs, taskStatus } from '../domain/briefs.ts'
import { holdable, recordHolds } from '../domain/holds.ts'
import { countRunningRuns, setTeamPaused, teamPausedAt } from '../domain/team-pause.ts'
import { homeChanged } from '../domain/main-agent/main.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import type { BriefControl } from './brief-control.ts'
import { requestIdempotency } from './idempotency.ts'
import type { PauseGuard } from './pause-guard.ts'
import type { TaskHolds } from './task-holds.ts'

const IdRow = z.object({ brief_id: z.string() })
const DetailRow = z.object({ detail: z.string() })
const TEAM = { kind: 'team', id: 'team' } as const

export interface TeamPauseDeps {
  db: ScoreDb
  ingest: Ingest
  control: BriefControl
  holds: TaskHolds
  dispatch?: () => void
  clock?: () => number
  orchestrator?: Pick<Orchestrator, 'recordHold'> & Partial<Pick<Orchestrator, 'admissionChanged'>>
}
/** What didn't follow: runs of a plan and tasks that weren't held by a Pause, or not let go by a Resume. */
export interface TeamLeft {
  briefs: string[]
  tasks: string[]
}
export type TeamPause = ReturnType<typeof createTeamPause>

// Pause everyone (H): holds Score's dispatch queue for all agents and pauses every running brief through the
// same logic as a single brief. Steps already running finish. The page and a linked phone (decision 235) both come here.
export function createTeamPause(deps: TeamPauseDeps) {
  const { db, ingest, control, holds, dispatch, orchestrator } = deps
  const isPaused = () => db.read((sqlite) => teamPausedAt(sqlite)) !== null

  async function change(
    action: 'set' | 'lift',
    guard: PauseGuard | undefined,
    write: (sqlite: DatabaseSync, now: string) => DomainEventDraft[],
  ): Promise<void> {
    if (guard) db.read(guard.still)
    // Journaled first: an orchestration's admissions depend on this hold (fix-h item 2).
    orchestrator?.recordHold({ kind: 'team' }, action)
    try {
      await ingest.submit({
        source: 'team',
        identity: randomUUID(),
        apply({ sqlite, now }) {
          guard?.still(sqlite)
          const drafts = write(sqlite, now)
          guard?.done(sqlite, now)
          // Told to whoever is open elsewhere: another window, a linked phone.
          return [...drafts, homeChanged(sqlite)]
        },
      })
    } catch (error) {
      // Nothing was written, so the journal says again what is so.
      orchestrator?.recordHold({ kind: 'team' }, isPaused() ? 'set' : 'lift')
      throw error
    }
  }

  return {
    async pause(guard?: PauseGuard): Promise<TeamLeft> {
      let targets: string[] = []
      await change('set', guard, (sqlite, now) => {
        sqlite
          .prepare('UPDATE team_state SET paused_at = ? WHERE id = 1 AND paused_at IS NULL')
          .run(now)
        targets = listBriefs(sqlite, 'active', Date.parse(now))
          // An orchestration's brief is held by its own admission checks (the team hold above); pausing it as a brief
          // would put a second owner on the run, and Team Resume would then clear the wrong hold.
          .filter((brief) => brief.status === 'running' && !ownerOfBrief(sqlite, brief.id))
          .map((brief) => brief.id)
        for (const id of targets)
          sqlite.prepare('INSERT OR IGNORE INTO team_paused_briefs (brief_id) VALUES (?)').run(id)
        // Tasks that exist already (standalone ones too) are held under the team owner, like later arrivals; the
        // intent is written before Hermes is touched, so recovery finishes it after a crash.
        recordHolds(
          sqlite,
          TEAM,
          z
            .array(DetailRow)
            .parse(sqlite.prepare('SELECT detail FROM task_projections').all())
            .map((row) => TaskDetailSchema.parse(JSON.parse(row.detail)))
            .filter((task) => holdable(sqlite, task.id, taskStatus(task)))
            .map((task) => task.id),
          now,
        )
        return appsHeld(sqlite)
      })
      const briefs: string[] = []
      for (const id of targets) {
        try {
          await control.pause(id)
        } catch {
          briefs.push(id)
        }
      }
      return { briefs, tasks: await holds.apply(TEAM, isPaused) }
    },

    async resume(guard?: PauseGuard): Promise<TeamLeft> {
      let targets: string[] = []
      await change('lift', guard, (sqlite) => {
        setTeamPaused(sqlite, null)
        targets = z
          .array(IdRow)
          .parse(sqlite.prepare('SELECT brief_id FROM team_paused_briefs ORDER BY rowid').all())
          .map((row) => row.brief_id)
        // The briefs this Pause paused are resumed in the same transaction as the team: after a crash, startup
        // recovery sees them unpaused and releases their task holds, instead of leaving them paused for good.
        const drafts = targets.flatMap((id) => {
          sqlite.prepare('UPDATE briefs SET paused_at = NULL WHERE id = ?').run(id)
          sqlite.prepare('DELETE FROM team_paused_briefs WHERE brief_id = ?').run(id)
          return sqlite.prepare('SELECT 1 FROM briefs WHERE id = ?').get(id) === undefined
            ? []
            : emitBriefChange(sqlite, id, true)
        })
        return [...drafts, ...appsHeld(sqlite)]
      })
      // v8.1 item 2: a lifted hold can make waiting work admissible.
      await orchestrator?.admissionChanged?.()
      dispatch?.()
      const briefs: string[] = []
      for (const id of targets) {
        try {
          if ((await holds.release({ kind: 'brief', id })).length) briefs.push(id)
        } catch {
          briefs.push(id)
        }
      }
      // Tasks that arrived while everyone was paused are held under the team owner.
      return { briefs, tasks: await holds.release(TEAM) }
    },
  }
}

/** `affectedRuns` counts the runs that go on; none is stopped. Answers what pauses, for the phones. */
export function registerTeamPauseRoutes(app: FastifyInstance, deps: TeamPauseDeps): TeamPause {
  const { db } = deps
  const receipts = requestIdempotency(db, deps.clock ?? Date.now)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  const pauses = createTeamPause(deps)
  const answer = ({ briefs, tasks }: TeamLeft, paused: boolean, message: string) => {
    if (briefs.length || tasks.length)
      throw new HttpError(502, 'hermes_unavailable', message, { briefIds: briefs, taskIds: tasks })
    return { paused, affectedRuns: db.read((sqlite) => countRunningRuns(sqlite)) }
  }
  app.post('/api/team/pause', mutation, async () =>
    answer(
      await pauses.pause(),
      true,
      'Paused, but some runs couldn’t hold all their tasks. Try Pause again.',
    ),
  )
  app.post('/api/team/resume', mutation, async () =>
    answer(
      await pauses.resume(),
      false,
      'Resumed, but some runs couldn’t be fully resumed. Try Resume again.',
    ),
  )
  return pauses
}
