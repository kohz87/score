import { effortForTurn } from './chat-efforts.ts'
import { modelForTurn } from './chat-models.ts'
import { startRoomThreadCount } from './subagents.ts'
import type { ScoreDb } from '../db/index.ts'
import { readApart, Troubles } from '../db/row-by-row.ts'
import { actsInProcess, isCodingId } from '../engines/engine-of.ts'
import { enginePort, type EnginePort } from '../engines/registry.ts'
import type { HermesPort } from '../hermes/index.ts'
import type { Ingest } from '../hub/ingest.ts'
import { HttpError } from '../errors.ts'
import { joinsRooms, turnRefusal } from './room-agents.ts'
import { copyKey, heldCopies } from './copy-holds.ts'
import { compactingKey, compactingSessions, rewindingRooms } from './room-rewinding.ts'
import { continuationFor } from './outside-sessions.ts'
import { failMessageRun, MessageRunSchema, type MessageRun } from './message-runs.ts'
import { sessionFor } from './job-sessions.ts'
import { hashXtc, mintXtc, withXtc } from './exchanges/capability.ts'
import { exchangesRoom, freezeInput, imageIds } from './routing-admission.ts'
import { queuedTurns } from './routing-queue.ts'
import { settleRefusal } from './routing-refusals.ts'
import { summariseJobs } from './routing-summaries.ts'

/** How soon a turn that couldn't start is tried again. */
const RETRY_MS = 10_000

/** How long a turn waits for an outside session to go quiet before it fails with `session_busy`. */
export const SESSION_BUSY_WAIT_MS = 10 * 60_000

/** Durable queue; only one active turn per (room, agent). */
export class RoutingDispatcher {
  private readonly port: EnginePort
  private flight: Promise<void> | undefined
  /** False from the moment a pass has looked for the last time, so that whoever asks after that starts another. */
  private passing = false
  private closed = false
  /** The automatic summaries being asked for, one batch of events after the other. */
  private summaries: Promise<void> = Promise.resolve()
  /** When each turn first found its continued outside session busy. */
  private readonly busySince = new Map<string, number>()
  private readonly troubles: Troubles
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
    this.troubles = new Troubles(onError)
    this.unsubscribe = ingest.onCommitted((events) => {
      const completed = events.flatMap((event) =>
        event.type === 'message.completed' && !event.data.goesOn ? [event.data.messageId] : [],
      )
      // Not returned: a pass lasts as long as agents talk, and every later batch of events would wait for it in memory.
      if (completed.length)
        this.summaries = this.summaries
          .then(() => summariseJobs({ db, ingest, closed: () => this.closed }, new Set(completed)))
          .catch(onError)
          .then(() => this.kick())
    })
    this.timer = setInterval(() => {
      this.kick()
    }, RETRY_MS)
    this.timer.unref()
  }

  /** Starts what is queued. Nobody waits for it: a pass lasts as long as agents talk, in whatever room. */
  kick(): void {
    this.dispatch().catch(this.onError)
  }

  /**
   * One pass over the queue; whoever asks meanwhile gets the same one. A turn that can't start is reported to `onError`,
   * not to the caller, as it may belong to any room.
   */
  dispatch(): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (this.flight && this.passing) return this.flight
    this.passing = true
    const flight = this.pump().finally(() => {
      if (this.flight === flight) this.flight = undefined
    })
    this.flight = flight
    return flight
  }

  /** Test aid: resolves once no pass runs and no summary is being asked for. */
  async idle(): Promise<void> {
    let summaries: Promise<void> | undefined
    while (this.flight || summaries !== this.summaries) {
      summaries = this.summaries
      await summaries
      await this.flight?.catch(() => undefined)
    }
  }

  private async pump(): Promise<void> {
    // When each turn still queued was last tried. A pass lasts as long as agents keep handing over (decision 197), so a
    // turn that couldn't start is tried again within it, not only by the next one.
    const tried = new Map<string, number>()
    try {
      while (!this.closed) {
        // A frozen home sends no chat reply (decision 72); the replies stay queued until the history is reset.
        if (this.port.executionHold?.() != null) break
        const pending = this.db.read((sqlite) => queuedTurns(sqlite, undefined, this.troubles))
        const queued = new Set(pending.map((row) => row.turn_id))
        for (const turnId of tried.keys()) if (!queued.has(turnId)) tried.delete(turnId)
        const job = pending.find(
          (row) =>
            Date.now() - (tried.get(row.turn_id) ?? -Infinity) >= RETRY_MS &&
            !rewindingRooms.has(row.room_id) &&
            !compactingSessions.has(compactingKey(row.room_id, row.agent_id)) &&
            !heldCopies.has(copyKey(row.job_id ?? '', row.agent_id)) &&
            // Its engine is full: the turn stays queued, untried, and the next pass asks again. Those behind it go on.
            // A turn that will be refused needs no place: it is refused now.
            this.canGoOn(row),
        )
        if (!job) break
        tried.set(job.turn_id, Date.now())
        let sessionId: string | undefined
        try {
          const refused = this.refusal(job)
          if (refused !== null)
            throw new HttpError(422, 'unsupported_agent', refused, { notice: refused })
          await freezeInput(this.ingest, job)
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
              ? this.db.read((sqlite) => continuationFor(sqlite, job.room_id, job.agent_id))
                  .sessionId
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
          const images = this.db.read((sqlite) => imageIds(sqlite, job))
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
              !actsInProcess(sqlite, job.agent_id) &&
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
          if (await settleRefusal(this.ingest, job, sessionId, error)) continue
          this.onError(error)
        }
      }
    } finally {
      // Here, in the same step as the last look: one promise step later a turn queued in between would be missed.
      this.passing = false
    }
  }

  /** Asked of each turn before one is chosen: one about which it can't be said stays queued, and those behind it go on. */
  private canGoOn(turn: MessageRun): boolean {
    const asked = readApart(
      () => this.port.engines.hasPlace(turn.agent_id) || this.refusal(turn) !== null,
    )
    if (!asked.ok) this.troubles.tell(`Turn ${turn.turn_id}`, asked.error)
    return asked.ok && asked.value
  }

  private refusal(turn: MessageRun): string | null {
    return this.db.read((sqlite) => turnRefusal(sqlite, turn))
  }

  async close(): Promise<void> {
    this.closed = true
    this.unsubscribe()
    clearInterval(this.timer)
    await this.idle()
  }
}
