import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { isCredentialPath } from '../domain/watch-sensitive.ts'
import type { BeforeWrites } from '../runtimes/score/tools/before-write.ts'
import { folderKey } from '../workspace/agent-workspace.ts'
import { etagOf } from '../workspace/workspace.ts'
import { createKeptCopies, type KeptCopies } from './kept-copies.ts'
import { isSecretPath, mayHoldKey } from './remote/find-keys.ts'

// What stood in a file before a run of Score's own agent changed it first, and what the run left (RT.U4-12). The order is what
// makes it safe: the copy, the row, the agent's write, "done". Whenever Score is killed in between, the file itself says
// whether the write happened. The texts go back into the file, or into a comparison for a person who may open it now
// (run-compare.ts), and nowhere else.

/** Of one run, and of all together, as they lie on the disk. The oldest make room. */
export const RUN_TEXTS_MAX = 20 * 1024 * 1024
export const ALL_TEXTS_MAX = 500 * 1024 * 1024

const RowSchema = z.object({
  run_id: z.string(),
  path: z.string(),
  agent_id: z.string(),
  folder: z.string(),
  before: z.enum(['absent', 'kept', 'key', 'full', 'lost']),
  before_etag: z.string().nullable(),
  before_copy: z.string().nullable(),
  before_size: z.number(),
  mode: z.number().nullable(),
  was_etag: z.string().nullable(),
  left_etag: z.string(),
  settled: z.number(),
  others: z.number(),
  after_copy: z.string().nullable(),
  after_size: z.number(),
  at: z.string(),
})
export type RunText = z.infer<typeof RowSchema>
const COLUMNS = Object.keys(RowSchema.shape) as (keyof RunText)[]
const PUT = `INSERT OR REPLACE INTO run_texts (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`

const putRow = (sqlite: DatabaseSync, row: RunText) =>
  sqlite.prepare(PUT).run(...COLUMNS.map((name) => row[name]))
const dropRow = (sqlite: DatabaseSync, { run_id, path }: RunText) =>
  sqlite.prepare('DELETE FROM run_texts WHERE run_id = ? AND path = ?').run(run_id, path)

export const runTextRows = (sqlite: DatabaseSync, where = '', ...values: string[]): RunText[] =>
  sqlite
    .prepare(`SELECT * FROM run_texts ${where}`)
    .all(...values)
    .map((row) => RowSchema.parse(row))

/** What a file was left as: the last write of a run that was killed may not have happened. */
export const leftBy = (row: RunText, now: string | null): string | null =>
  !row.settled && now === row.was_etag ? now : row.left_etag

/** A folder's key, and the copy's id in it. */
type Copy = [folder: string, id: string | null]
const NO_AFTER = { after_copy: null, after_size: 0 }

export interface RunTexts extends BeforeWrites {
  of(runId: string): RunText[]
  /** The copy that has this hash, for it goes into a person's file or comparison. Null: it isn't kept, or not any more. */
  text(row: RunText, which: 'before' | 'after', etag: string | null): Promise<Buffer | null>
  /** Before undoing takes it away: what the run left, so that it can come back. */
  keepAfter(row: RunText, file: { bytes: Buffer; mode: number }): Promise<void>
  /** For tidying alone. */
  copies: KeptCopies
}

export interface RunTextsDeps {
  db: ScoreDb
  /** Score's own folder. */
  home: string
  clock(this: void): number
  onError(this: void, error: unknown): void
  /** Tests only: other limits. */
  limits?: { run: number; all: number }
}

export function createRunTexts(deps: RunTextsDeps): RunTexts {
  const { db, home, clock, onError } = deps
  const { run: runMax, all: allMax } = deps.limits ?? { run: RUN_TEXTS_MAX, all: ALL_TEXTS_MAX }
  const copies = createKeptCopies(path.join(home, 'code', 'before'), clock)

  const rowOf = (runId: string, file: string): RunText | undefined =>
    db.read((sqlite) => runTextRows(sqlite, 'WHERE run_id = ? AND path = ?', runId, file))[0]
  /** A copy that stays by mistake is found by the tidying. */
  const drop = (folder: string, id: string | null) =>
    id === null ? undefined : copies.drop(folder, id).catch(onError)
  const sizeOf = (sqlite: DatabaseSync, where = '', ...values: string[]) =>
    Number(
      sqlite
        .prepare(`SELECT coalesce(sum(before_size + after_size), 0) AS n FROM run_texts ${where}`)
        .get(...values)!['n'],
    )

  /** The oldest copies of other runs go until all fit. Answers with those that have to go from the disk. */
  function makeRoom(sqlite: DatabaseSync, runId: string): Copy[] {
    let over = sizeOf(sqlite) - allMax
    if (over <= 0) return []
    const went: Copy[] = []
    for (const row of runTextRows(
      sqlite,
      'WHERE run_id != ? AND before_size + after_size > 0 ORDER BY at',
      runId,
    )) {
      if (over <= 0) break
      over -= row.before_size + row.after_size
      went.push([row.folder, row.before_copy], [row.folder, row.after_copy])
      const before = row.before === 'kept' ? 'full' : row.before
      putRow(sqlite, { ...row, before, before_copy: null, before_size: 0, ...NO_AFTER })
    }
    return went
  }
  const dropAll = (copies: Copy[]) => Promise.all(copies.map(([folder, id]) => drop(folder, id)))
  /** What the run left makes room for what stood before it: only that can't be had from anywhere else. */
  function dropAfters(sqlite: DatabaseSync, runId: string): Copy[] {
    const rows = runTextRows(sqlite, 'WHERE run_id = ? AND after_copy IS NOT NULL', runId)
    for (const row of rows) putRow(sqlite, { ...row, ...NO_AFTER })
    return rows.map((row) => [row.folder, row.after_copy])
  }

  /** It was written. What the run left is kept too, so that it can be compared after somebody else's change; without room, not. */
  async function settle({ run_id, path: file, folder, before, left_etag }: RunText, text: Buffer) {
    const isWanted = before === 'kept' || before === 'absent'
    const copy = isWanted ? await copies.put(folder, text).catch(onError) : undefined
    try {
      const unused = db.tx((sqlite) => {
        const [now] = runTextRows(sqlite, 'WHERE run_id = ? AND path = ?', run_id, file)
        if (now?.left_etag !== left_etag) return copy?.id ?? null
        const more = (copy?.size ?? 0) - now.after_size
        const fits =
          sizeOf(sqlite, 'WHERE run_id = ?', run_id) + more <= runMax &&
          sizeOf(sqlite) + more <= allMax
        const after = copy && fits ? { after_copy: copy.id, after_size: copy.size } : NO_AFTER
        putRow(sqlite, { ...now, settled: 1, ...after })
        return after.after_copy === null ? (copy?.id ?? null) : null
      })
      await drop(folder, unused)
      return true
    } catch (error) {
      // The row stays open, and the file is asked instead.
      onError(error)
      await drop(folder, copy?.id ?? null)
      return false
    }
  }

  return {
    copies,
    of: (runId) => db.read((sqlite) => runTextRows(sqlite, 'WHERE run_id = ?', runId)),
    needsText: ({ runId }, file) => rowOf(runId, file) === undefined,

    async note({ runId, agentId, place }, file, { expect, before, text }) {
      const folder = folderKey(await realpath(place.folder).catch(() => path.resolve(place.folder)))
      const was = expect?.slice(0, 32) ?? null
      const written = Buffer.from(text)
      const old = rowOf(runId, file)
      const secret = isSecretPath(file) || isCredentialPath(file) || mayHoldKey(written)
      const last = { was_etag: was, left_etag: etagOf(written), settled: 0 }
      const at = new Date(clock()).toISOString()
      let row: RunText
      if (old) {
        // The run writes over what it left itself, or something else was there in between.
        const own =
          old.folder === folder &&
          (was === old.left_etag || (old.settled === 0 && was === old.was_etag))
        row = { ...old, folder, ...last, others: own ? old.others : 1, at }
        if (secret || old.folder !== folder)
          // prettier-ignore
          row = { ...row, before: secret ? 'key' : 'lost', before_copy: null, before_size: 0, ...NO_AFTER }
      } else {
        row = {
          ...{ run_id: runId, path: file, agent_id: agentId, folder, ...last, others: 0, at },
          ...{ before: 'absent', before_etag: was, before_copy: null, before_size: 0 },
          ...{ mode: before?.mode ?? null, ...NO_AFTER },
        }
        if (secret || (before && mayHoldKey(before.content))) row.before = 'key'
        else if (was !== null) {
          row.before = 'lost'
          try {
            // Whoever calls this read the file at another moment than it says.
            if (before && etagOf(before.content) === was) {
              const copy = await copies.put(folder, before.content)
              Object.assign(row, { before: 'kept', before_copy: copy.id, before_size: copy.size })
            }
          } catch (error) {
            // A full disk, say. The agent goes on, and the card says that there is no copy.
            onError(error)
          }
        }
      }
      const added = old ? null : row.before_copy
      let went: Copy[] = []
      try {
        db.durableTx((sqlite) => {
          const isOver = () => sizeOf(sqlite, 'WHERE run_id = ?', runId) + row.before_size > runMax
          went = added !== null && isOver() ? dropAfters(sqlite, runId) : []
          if (added !== null && isOver())
            row = { ...row, before: 'full', before_copy: null, before_size: 0 }
          putRow(sqlite, row)
          went.push(...makeRoom(sqlite, runId))
        })
      } catch (error) {
        onError(error)
        await drop(folder, added)
        throw error
      }
      if (row.before_copy !== added && added !== null) await drop(folder, added)
      await dropAll(went)

      return {
        async done() {
          if (!(await settle(row, written)) || !old) return
          if (old.before_copy !== row.before_copy) await drop(old.folder, old.before_copy)
          await drop(old.folder, old.after_copy)
        },
        async nothing() {
          try {
            db.tx((sqlite) => (old ? putRow(sqlite, old) : dropRow(sqlite, row)))
          } catch (error) {
            // The row stays open, and the file is asked instead.
            return onError(error)
          }
          if (!old) await drop(folder, row.before_copy)
        },
      }
    },

    async text(row, which, etag) {
      const id = row[`${which}_copy`]
      const bytes = id === null ? null : await copies.read(row.folder, id)
      return bytes && etagOf(bytes) === etag ? bytes : null
    },

    async keepAfter(row, { bytes, mode }) {
      const copy = await copies.put(row.folder, bytes)
      let went: Copy[] = []
      const old = db.tx((sqlite) => {
        const [now] = runTextRows(sqlite, 'WHERE run_id = ? AND path = ?', row.run_id, row.path)
        // Tidied in this moment: it isn't offered again.
        if (!now) return copy.id
        sqlite
          .prepare(
            `UPDATE run_texts SET after_copy = ?, after_size = ?, mode = CASE before WHEN 'absent' THEN ? ELSE mode END
             WHERE run_id = ? AND path = ?`,
          )
          .run(copy.id, copy.size, mode & 0o777, row.run_id, row.path)
        went = makeRoom(sqlite, row.run_id)
        return now.after_copy
      })
      await drop(row.folder, old)
      await dropAll(went)
    },
  }
}
