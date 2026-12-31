import type { DatabaseSync } from 'node:sqlite'
import { LongWorkSchema, type LongWork, type LongWorkOutput } from '@score/contract'
import { z } from 'zod'
import { noteProgramHeard } from '../../../domain/message-runs.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { outputOf } from './output-file.ts'
import { WorkState } from './work-state.ts'

export function saveOutput(
  sqlite: DatabaseSync,
  runId: string,
  commandId: string,
  { text, cut }: LongWorkOutput,
): void {
  sqlite
    .prepare(
      `INSERT INTO coding_work_output (run_id, command_id, text, cut) VALUES (?, ?, ?, ?)
       ON CONFLICT (run_id, command_id) DO UPDATE SET text = excluded.text, cut = excluded.cut`,
    )
    .run(runId, commandId, text, cut ? 1 : 0)
}

/** The turn itself rests, and something that it started is at work. */
export const isBeside = ({ state, commands, agents }: LongWork): boolean =>
  state === 'waiting' && [...commands, ...agents].some((one) => one.state === 'running')

/** Whether a failure of this turn waits to be looked at: so a chat is read without the words of its older turns. */
export function noteUnopened(sqlite: DatabaseSync, { runId, commands, agents }: LongWork): void {
  const seen = sqlite.prepare('SELECT 1 FROM coding_work_seen WHERE run_id = ? AND task_id = ?')
  const waits = [...commands, ...agents].some(
    ({ id, state }) => state === 'failed' && !seen.get(runId, id),
  )
  sqlite.prepare('UPDATE coding_work SET unopened = ? WHERE run_id = ?').run(waits ? 1 : 0, runId)
}

export function saveWork(sqlite: DatabaseSync, work: LongWork): DomainEventDraft[] {
  const { runId, state, now, updatedAt } = work
  sqlite
    .prepare(
      `INSERT INTO coding_work (run_id, state, updated_at, beside) VALUES (?, ?, ?, ?)
       ON CONFLICT (run_id) DO UPDATE
         SET state = excluded.state, updated_at = excluded.updated_at, beside = excluded.beside`,
    )
    .run(runId, JSON.stringify(work), updatedAt, isBeside(work) ? 1 : 0)
  // One that works once more may fail once more, and that wasn't looked at.
  const again = sqlite.prepare('DELETE FROM coding_work_seen WHERE run_id = ? AND task_id = ?')
  for (const one of work.agents) if (one.state === 'running') again.run(runId, one.id)
  noteUnopened(sqlite, work)
  return [
    { type: 'long-work.changed', data: { runId, state, now, updatedAt } },
    // Waiting for a command of its own isn't silence (RT.CC-10).
    ...(isBeside(work) ? noteProgramHeard(sqlite, runId, updatedAt, true) : []),
  ]
}

const Row = z.object({ state: z.string(), status: z.string(), ended_at: z.string().nullable() })

/** Null: that turn isn't long work. After a restart in the middle of one, what stood open then is over too. */
export function readWork(sqlite: DatabaseSync, runId: string): LongWork | null {
  const found = sqlite
    .prepare(
      'SELECT w.state, r.status, r.ended_at FROM coding_work w JOIN runs r ON r.id = w.run_id WHERE w.run_id = ?',
    )
    .get(runId)
  return found ? workOfRow(found) : null
}

/**
 * After a restart: turns that are over by now, but not in what they told last. Written down, and told to every open page, which would
 * go on showing them at work.
 */
export function endLeftWork(sqlite: DatabaseSync): DomainEventDraft[] {
  const left = sqlite
    .prepare(
      `SELECT w.run_id FROM coding_work w JOIN runs r ON r.id = w.run_id
       WHERE r.status NOT IN ('queued', 'running', 'waiting_for_approval') AND w.state NOT LIKE '%"state":"ended"%'`,
    )
    .all()
  return left.flatMap(({ run_id: runId }) => {
    const work = readWork(sqlite, String(runId))
    return work ? saveWork(sqlite, work) : []
  })
}

/** The same of a row with `state`, `status` and `ended_at`: nothing runs in it once its turn is over. */
export function workOfRow(found: unknown): LongWork {
  const row = Row.parse(found)
  const work = LongWorkSchema.parse(JSON.parse(row.state))
  if (/^(?:queued|running|waiting_for_approval)$/.test(row.status) || work.state === 'ended')
    return work
  const endedAt = row.ended_at ?? work.updatedAt
  const over = <T extends { state: string; endedAt: string | null }>(one: T): T =>
    one.state === 'running' ? { ...one, state: 'stopped', endedAt } : one
  return LongWorkSchema.parse({
    ...{ ...work, state: 'ended', now: null },
    commands: work.commands.map(over),
    agents: work.agents.map((agent) => ({ ...over(agent), doing: null, asks: undefined })),
  })
}

export function readOutput(
  sqlite: DatabaseSync,
  runId: string,
  commandId: string,
): LongWorkOutput | null {
  const row = sqlite
    .prepare('SELECT text, cut FROM coding_work_output WHERE run_id = ? AND command_id = ?')
    .get(runId, commandId) as { text: string; cut: number } | undefined
  return row ? { text: row.text, cut: row.cut === 1 } : null
}

/** Every open page reads the chat again each time. */
export const SAVE_EVERY_MS = 2_000

export interface WorkSink {
  submit(apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[]): Promise<unknown>
  onError?: ((error: unknown) => void) | undefined
}

/** Keeps what a long turn does, a few seconds behind it. */
export class WorkKeeper {
  readonly state: WorkState
  private timer: NodeJS.Timeout | undefined
  private beside = false

  constructor(
    private readonly runId: string,
    private readonly sink: WorkSink,
  ) {
    this.state = new WorkState(runId, (commandId, file) => {
      const output = file === null ? this.state.agentOutput(commandId) : outputOf(file, commandId)
      if (output)
        this.put((sqlite, now) => {
          const first = saveWork(sqlite, this.state.value(now))
          saveOutput(sqlite, runId, commandId, output)
          return first
        })
    })
    this.save()
  }

  /** Whether something changed. */
  record(value: unknown): boolean {
    const at = new Date().toISOString()
    if (!this.state.record(value, at)) return false
    const beside = isBeside(this.state.value(at))
    // At once: whether the next record counts as the start of a silence depends on it.
    if (beside !== this.beside) this.save()
    else this.timer ??= setTimeout(() => this.save(), SAVE_EVERY_MS)
    this.beside = beside
    return true
  }

  /** One of its own agents waits for the person's yes, or no more: written down at once, as its card is. */
  asks(id: string, waits: boolean): void {
    if (this.state.asks(id, waits)) this.save()
  }

  /** What a command of this turn wrote so far, or what an own agent did. */
  outputNow(commandId: string): LongWorkOutput | null {
    // The file of an own agent is the program's record of it, not words for a person.
    const did = this.state.agentOutput(commandId)
    if (did) return did
    const file = this.state.fileOf(commandId)
    return file === null ? null : outputOf(file, commandId)
  }

  end(isWell = false): void {
    this.state.end(new Date().toISOString(), isWell)
    this.save()
  }

  private save(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.put((sqlite, now) => saveWork(sqlite, this.state.value(now)))
  }

  private put(apply: Parameters<WorkSink['submit']>[0]): void {
    void (async () => this.sink.submit(apply))().catch((error: unknown) =>
      this.sink.onError?.(error),
    )
  }
}
