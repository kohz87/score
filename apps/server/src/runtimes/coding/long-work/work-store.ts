import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { basename } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { LongWorkSchema, type LongWork, type LongWorkOutput } from '@score/contract'
import { z } from 'zod'
import { noteProgramHeard } from '../../../domain/message-runs.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { lastOf, plainWords } from './last-of.ts'
import { WorkState } from './work-state.ts'

/** Read before the keys are taken out, so that a key whose name is just above what is kept is still known as one. */
const READ_BYTES = 64 * 1024

/** The end of the file that the program named for this command. Only an ordinary file of that name, and never through a link. */
export function outputOf(file: string, commandId: string): LongWorkOutput | null {
  if (basename(file) !== `${commandId}.output`) return null
  let handle: number | null = null
  try {
    handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const { size, ...stat } = fstatSync(handle)
    if ((stat.mode & constants.S_IFMT) !== constants.S_IFREG) return null
    const from = Math.max(0, size - READ_BYTES)
    const bytes = Buffer.alloc(size - from)
    const read = readSync(handle, bytes, 0, bytes.length, from)
    const all = bytes.subarray(0, read).toString('utf8')
    // The first line may have lost its beginning, and with it what says that a word in it is a key.
    const whole = from === 0 ? all : all.slice(all.indexOf('\n') + 1 || all.length)
    return lastOf(plainWords(whole), from > 0)
  } catch {
    return null
  } finally {
    if (handle !== null) closeSync(handle)
  }
}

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

export function saveWork(sqlite: DatabaseSync, work: LongWork): DomainEventDraft[] {
  const { runId, state, now, updatedAt } = work
  sqlite
    .prepare(
      `INSERT INTO coding_work (run_id, state, updated_at, beside) VALUES (?, ?, ?, ?)
       ON CONFLICT (run_id) DO UPDATE
         SET state = excluded.state, updated_at = excluded.updated_at, beside = excluded.beside`,
    )
    .run(runId, JSON.stringify(work), updatedAt, isBeside(work) ? 1 : 0)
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
    agents: work.agents.map((agent) => ({ ...over(agent), doing: null })),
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

const SAVE_EVERY_MS = 2_000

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

  /** What a command of this turn wrote so far, or what an own agent did. */
  outputNow(commandId: string): LongWorkOutput | null {
    // The file of an own agent is the program's record of it, not words for a person.
    const did = this.state.agentOutput(commandId)
    if (did) return did
    const file = this.state.fileOf(commandId)
    return file === null ? null : outputOf(file, commandId)
  }

  end(): void {
    this.state.end(new Date().toISOString())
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
