import { effortForTurn } from './chat-efforts.ts'
import { modelForTurn } from './chat-models.ts'
import { startRoomThreadCount } from './subagents.ts'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { isCodingId } from '../engines/engine-of.ts'
import { enginePort, type EnginePort } from '../engines/registry.ts'
import type { HermesPort } from '../hermes/index.ts'
import type { Ingest } from '../hub/ingest.ts'
import { HttpError } from '../errors.ts'
import { joinsRooms, turnRefusal } from './room-agents.ts'
import { requestSummary, shouldAutoSummarise } from './room-summaries.ts'
import { compactingKey, compactingSessions, rewindingRooms } from './room-rewinding.ts'
import { continuationFor, markSummarySent } from './outside-sessions.ts'
import {
  failMessageRun,
  MessageRunSchema,
  retryReply,
  roomRunInput,
  type MessageRun,
} from './message-runs.ts'
import { isSuccessorSession, retireSession, sessionFor, usesRoomSession } from './job-sessions.ts'
import { hashXtc, mintXtc, withXtc } from './exchanges/capability.ts'
import { jobRunInput } from './exchanges/context.ts'

/** How soon a turn that couldn't start is tried again. */
const RETRY_MS = 10_000

/** How long a turn waits for an outside session to go quiet before it fails with `session_busy`. */
export const SESSION_BUSY_WAIT_MS = 10 * 60_000

/** A refusal may carry the sentence the room should show (a coding CLI that is missing or untested). */
function refusalNotice(error: HttpError): string | undefined {
  const notice = (error.details as { notice?: unknown } | undefined)?.notice
  return typeof notice === 'string' ? notice : undefined
}

/** Durable queue; only one active turn per (room, agent). */
export class RoutingDispatcher {
  private readonly port: EnginePort
  private flight: Promise<void> | undefined
  private closed = false
  /** When each turn first found its continued outside session busy. */
  private readonly busySince = new Map<string, number>()
  private readonly unsubscribe: () => void
  private readonly timer: NodeJS.Timeout

  constructor(
    private readonly db: ScoreDb,
    private readonly ingest: Ingest,
    /** A bare Hermes port (tests) is guarded here. */
    port: HermesPort,
    private readonly onError: (error: unknown) => void,
  ) {
    this.port = enginePort({ port, db })
    this.unsubscribe = ingest.onCommitted((events) => {
      const completed = events.flatMap((event) =>
        event.type === 'message.completed' ? [event.data.messageId] : [],
      )
      if (completed.length)
        return this.summarise(new Set(completed))
          .then(() => this.dispatch())
          .catch(onError)
    })
    this.timer = setInterval(() => {
      void this.dispatch().catch(onError)
    }, RETRY_MS)
    this.timer.unref()
  }

  /**
   * Opt-in summaries (PLAN 7.4a), one per job (11.1b): a job past its room's threshold gets a summary run through the
   * room's lead agent. Takes the ids of the messages that just completed.
   */
  private async summarise(messageIds: Set<string>): Promise<void> {
    const jobs = new Map<string, string>()
    this.db.read((sqlite) => {
      for (const messageId of messageIds) {
        const row = sqlite
          .prepare('SELECT room_id, job_id FROM messages WHERE id = ?')
          .get(messageId) as { room_id: string; job_id: string | null } | undefined
        if (row?.job_id) jobs.set(row.job_id, row.room_id)
      }
    })
    for (const [jobId, roomId] of jobs) {
      if (this.closed || !this.db.read((sqlite) => shouldAutoSummarise(sqlite, roomId, jobId)))
        continue
      await this.ingest.submit({
        source: 'routing',
        identity: randomUUID(),
        apply: ({ sqlite, now }) => {
          // Re-checked inside the transaction; a refusal (paused, nothing to cover) just means "not now".
          if (shouldAutoSummarise(sqlite, roomId, jobId)) requestSummary(sqlite, roomId, now, jobId)
          return []
        },
      })
    }
  }

  dispatch(): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (this.flight) return this.flight
    this.flight = this.pump().finally(() => {
      this.flight = undefined
    })
    return this.flight
  }

  private async pump(): Promise<void> {
    // When each turn still queued was last tried. A pass lasts as long as agents keep handing over (decision 197), so a
    // turn that couldn't start is tried again within it, not only by the next one.
    const tried = new Map<string, number>()
    let failure: unknown
    while (!this.closed) {
      // A frozen home sends no chat reply (decision 72); the replies stay queued until the history is reset.
      if (this.port.executionHold?.() != null) break
      const pending = this.db.read((sqlite) =>
        z.array(MessageRunSchema).parse(
          sqlite
            .prepare(
              `
        SELECT q.* FROM message_runs q WHERE q.state = 'pending' AND q.orchestration_attempt_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM agent_lifecycle l WHERE l.agent_id = q.agent_id AND l.state != 'ready'
        ) AND NOT EXISTS (
          SELECT 1 FROM team_state WHERE paused_at IS NOT NULL
        ) AND NOT EXISTS (
          SELECT 1 FROM agent_pauses held WHERE held.agent_id = q.agent_id
        ) AND NOT EXISTS (
          SELECT 1 FROM briefs paused WHERE paused.id = q.chain_id AND paused.paused_at IS NOT NULL
        ) AND NOT EXISTS (
          SELECT 1 FROM message_runs active WHERE active.room_id = q.room_id AND active.agent_id = q.agent_id AND active.state = 'active'
        ) AND NOT EXISTS (
          SELECT 1 FROM message_runs earlier WHERE earlier.room_id = q.room_id AND earlier.agent_id = q.agent_id
            AND earlier.state = 'pending' AND (earlier.created_at, earlier.rowid) < (q.created_at, q.rowid)
            AND NOT EXISTS (
              SELECT 1 FROM briefs held WHERE held.id = earlier.chain_id AND held.paused_at IS NOT NULL
            )
        ) ORDER BY q.created_at, q.rowid`,
            )
            .all(),
        ),
      )
      const queued = new Set(pending.map((row) => row.turn_id))
      for (const turnId of tried.keys()) if (!queued.has(turnId)) tried.delete(turnId)
      const job = pending.find(
        (row) =>
          Date.now() - (tried.get(row.turn_id) ?? -Infinity) >= RETRY_MS &&
          !rewindingRooms.has(row.room_id) &&
          !compactingSessions.has(compactingKey(row.room_id, row.agent_id)) &&
          // Its engine is full: the turn stays queued, untried, and the next pass asks again. Those behind it go on.
          // A turn that will be refused needs no place: it is refused now.
          (this.port.engines.hasPlace(row.agent_id) || this.refusal(row) !== null),
      )
      if (!job) break
      tried.set(job.turn_id, Date.now())
      let sessionId: string | undefined
      try {
        const refused = this.refusal(job)
        if (refused !== null)
          throw new HttpError(422, 'unsupported_agent', refused, { notice: refused })
        // Freeze the admission context once: a crash retry must match the adapter's intent payload.
        await this.ingest.submit({
          source: 'routing',
          identity: `input:${job.turn_id}`,
          apply: ({ sqlite }) => {
            if (job.admission_input !== null) return []
            // A room that routes with exchanges gives the turn its job's context and how to act (PLAN 11.1b). A
            // plan-first turn only proposes a plan, so it gets the room's context and no actions.
            let input =
              exchangesRoom(sqlite, job.room_id) && !job.plan_first
                ? jobRunInput(sqlite, job, {
                    coding: isCodingId(sqlite, job.agent_id),
                    actions: joinsRooms(sqlite, job.agent_id),
                  })
                : roomRunInput(
                    sqlite,
                    job.room_id,
                    job.input,
                    job.parent_message_id,
                    job.job_id,
                    job.alternative_of,
                  )
            // An imported room whose Hermes session could not be continued: the first turn carries a recap (PLAN 5.26).
            // Only the job that runs in the room's own session continues it.
            const continuation = continuationFor(sqlite, job.room_id, job.agent_id)
            if (
              continuation.summaryTurn &&
              continuation.summary &&
              usesRoomSession(sqlite, job.job_id)
            ) {
              input = `${input}\n\n${continuation.summary}`
              markSummarySent(sqlite, job.room_id, job.agent_id)
            }
            sqlite
              .prepare(
                'UPDATE message_runs SET admission_input = ? WHERE turn_id = ? AND admission_input IS NULL',
              )
              .run(input, job.turn_id)
            return []
          },
        })
        const frozen = this.db.read((sqlite) =>
          MessageRunSchema.parse(
            sqlite.prepare('SELECT * FROM message_runs WHERE turn_id = ?').get(job.turn_id),
          ),
        )
        // Cancelled (the message was edited) while its context was being frozen: do not start it.
        if (frozen.state !== 'pending') continue
        // A room that continues an outside session shares it with another surface: check again before every turn.
        // Only Hermes has such sessions: the guard refuses the question for any other agent, which would be asked forever.
        const continued =
          this.port.engines.engineOf(job.agent_id) === 'hermes'
            ? this.db.read((sqlite) => continuationFor(sqlite, job.room_id, job.agent_id)).sessionId
            : null
        if (continued) {
          const outside = await this.port.readOutsideSession(job.agent_id, continued)
          if (outside?.session.busy) {
            const since = this.busySince.get(job.turn_id) ?? Date.now()
            this.busySince.set(job.turn_id, since)
            if (Date.now() - since < SESSION_BUSY_WAIT_MS) continue
            this.busySince.delete(job.turn_id)
            await this.ingest.submit({
              source: 'routing',
              identity: `failed:${job.turn_id}`,
              apply: ({ sqlite, now }) =>
                failMessageRun(
                  sqlite,
                  job.turn_id,
                  'session_busy',
                  now,
                  'The original session stayed active on its other platform, so this turn was not started (session_busy). Send it again when that session has been quiet for a few minutes.',
                ),
            })
            continue
          }
          this.busySince.delete(job.turn_id)
        }
        const images = job.hop === 0 ? this.imageIds(job.parent_message_id) : []
        // Before the run's limits are written: a person's new request in a room's own thread has its total to itself.
        if (job.hop === 0 && job.job_id) {
          const jobId = job.job_id
          await this.ingest.submit({
            source: 'routing',
            identity: `subagents-new-request:${job.turn_id}`,
            apply: ({ sqlite }) => startRoomThreadCount(sqlite, jobId, job.chain_id),
          })
        }
        // A Hermes agent's turn in an exchanges room acts through the bridge tools with a capability of its own: a
        // fresh one per start, only its hash stored, filled into the payload in memory (brief §4.2).
        const capability = this.db.read(
          (sqlite) =>
            exchangesRoom(sqlite, job.room_id) &&
            !job.plan_first &&
            !isCodingId(sqlite, job.agent_id) &&
            joinsRooms(sqlite, job.agent_id),
        )
          ? mintXtc()
          : null
        if (capability)
          this.db.tx((sqlite) =>
            sqlite
              .prepare(
                "UPDATE message_runs SET xtc_hash = ? WHERE turn_id = ? AND state = 'pending'",
              )
              .run(hashXtc(capability), job.turn_id),
          )
        sessionId = this.db.read((sqlite) =>
          sessionFor(sqlite, {
            roomId: job.room_id,
            jobId: job.job_id ?? null,
            agentId: job.agent_id,
          }),
        )
        // Decision 178: this chat's effort for the agent, recorded on the turn for its reply's label.
        let effort: string | null = null
        await this.ingest.submit({
          source: 'routing',
          identity: `effort:${job.turn_id}`,
          apply: ({ sqlite }) => {
            const chosen = effortForTurn(sqlite, {
              roomId: job.room_id,
              agentId: job.agent_id,
              turnId: job.turn_id,
            })
            effort = chosen.effort
            // Decision 182: this chat's model for the agent, recorded on the turn beside its effort (a turn that already
            // names one, Try another, keeps it).
            return [
              ...chosen.drafts,
              ...modelForTurn(sqlite, {
                roomId: job.room_id,
                agentId: job.agent_id,
                turnId: job.turn_id,
              }).drafts,
            ]
          },
        })
        // What the turn runs on, as recorded: the chat's model, Try another's, or none (its own).
        const route = this.db.read(
          (sqlite) =>
            sqlite
              .prepare('SELECT model, provider FROM message_runs WHERE turn_id = ?')
              .get(job.turn_id) as { model: string | null; provider: string | null } | undefined,
        )
        // A turn sent again (a retry, a restart) finds its observation already applied: its effort is the recorded one.
        effort ??= this.db.read(
          (sqlite) =>
            (
              sqlite
                .prepare('SELECT effort FROM message_runs WHERE turn_id = ?')
                .get(job.turn_id) as { effort: string | null } | undefined
            )?.effort ?? null,
        )
        await this.port.engines.engineFor(job.agent_id).startRun({
          ...(effort ? { effort } : {}),
          agentId: job.agent_id,
          input: frozen.admission_input!,
          turnId: job.turn_id,
          sessionId,
          ...(job.job_id ? { jobId: job.job_id } : {}),
          ...(route?.model ? { model: route.model } : {}),
          ...(route?.provider ? { provider: route.provider } : {}),
          ...(images.length ? { images } : {}),
          ...(capability ? { render: (stored: string) => withXtc(stored, capability) } : {}),
        })
      } catch (error) {
        // Hermes 0.22.5 refuses a deleted session id for good (decision 128): the turn fails with a plain notice, the
        // agent continues in a successor session, and a reply to the person is sent again there once.
        if (error instanceof HttpError && error.code === 'session_deleted' && sessionId) {
          const refused = sessionId
          await this.ingest.submit({
            source: 'routing',
            identity: `session-deleted:${job.turn_id}`,
            apply: ({ sqlite, now }) => {
              // Only the first refusal retries: a successor refused again just gets the notice (no loop).
              const first = !isSuccessorSession(sqlite, job.agent_id, refused)
              retireSession(sqlite, job.agent_id, refused, now)
              const drafts = failMessageRun(
                sqlite,
                job.turn_id,
                'session_deleted',
                now,
                'My earlier conversation for this room was deleted in Hermes, so I’m starting a fresh one here. I won’t remember what was said before it.',
              )
              const retry = first ? sessionRetryable(sqlite, job.turn_id) : null
              // Best effort: a retry the room can't take now (paused, already answering) leaves the notice and the
              // person's own Retry; it must not undo the successor or the notice.
              if (retry)
                try {
                  retryReply(
                    sqlite,
                    retry.roomId,
                    retry.messageId,
                    `session-deleted:${job.turn_id}`,
                    now,
                    // The notice that the agent starts afresh must stay in view, not behind a newer version.
                    { group: false },
                  )
                } catch (error) {
                  if (!(error instanceof HttpError)) throw error
                }
              return drafts
            },
          })
          continue
        }
        // A permanent refusal (unknown or unserved agent, invalid input) would otherwise be retried every 10 s
        // forever: fail the turn once and tell the room. Transient errors keep retrying.
        if (
          error instanceof HttpError &&
          error.status >= 400 &&
          error.status < 500 &&
          ![408, 409, 429].includes(error.status)
        ) {
          await this.ingest.submit({
            source: 'routing',
            identity: `failed:${job.turn_id}`,
            apply: ({ sqlite, now }) =>
              failMessageRun(sqlite, job.turn_id, error.code, now, refusalNotice(error)),
          })
          continue
        }
        failure ??= error
        this.onError(error)
      }
    }
    if (failure) throw failure
  }

  private refusal(turn: MessageRun): string | null {
    return this.db.read((sqlite) => turnRefusal(sqlite, turn))
  }

  // Only the person's own message carries images; hand-offs between agents send none.
  private imageIds(messageId: string): string[] {
    const row = this.db.read((sqlite) =>
      sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(messageId),
    )
    const parts = z
      .object({ parts: z.string() })
      .transform((value) => JSON.parse(value.parts) as unknown)
      .pipe(z.array(z.object({ kind: z.string(), mediaId: z.string().optional() }).loose()))
      .safeParse(row)
    if (!parts.success) return []
    return parts.data.flatMap((part) =>
      part.kind === 'image' && part.mediaId ? [part.mediaId] : [],
    )
  }

  async close(): Promise<void> {
    this.closed = true
    this.unsubscribe()
    clearInterval(this.timer)
    await this.flight?.catch(() => undefined)
  }
}

function exchangesRoom(sqlite: DatabaseSync, roomId: string): boolean {
  const row = sqlite.prepare('SELECT routing FROM rooms WHERE id = ?').get(roomId) as
    { routing: string } | undefined
  return row?.routing === 'exchanges'
}

/** A reply to the person's own message (not a hand-off, orchestration or other purpose turn): sent again once. */
function sessionRetryable(
  sqlite: DatabaseSync,
  turnId: string,
): { roomId: string; messageId: string } | null {
  const row = sqlite
    .prepare(
      `SELECT room_id, message_id, hop, from_agent_id, purpose, orchestration_attempt_id
       FROM message_runs WHERE turn_id = ?`,
    )
    .get(turnId) as
    | {
        room_id: string
        message_id: string
        hop: number
        from_agent_id: string | null
        purpose: string | null
        orchestration_attempt_id: string | null
      }
    | undefined
  if (!row || row.hop !== 0 || row.from_agent_id || row.purpose || row.orchestration_attempt_id)
    return null
  return { roomId: row.room_id, messageId: row.message_id }
}
