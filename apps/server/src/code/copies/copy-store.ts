import type { DatabaseSync } from 'node:sqlite'
import { FolderRefSchema } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import type { Brought } from '../../domain/goals/work/place.ts'
import { folded, nameInCopy, type Never } from './brought.ts'

// The rows of `work_copies`, `work_installs` (decision 239) and `work_brought` (decision 241).

const RowSchema = z.object({
  ...{ id: z.string(), job_id: z.string(), agent_id: z.string() },
  ...{ root: z.string(), source: z.string(), chosen: z.string(), main: z.string() },
  source_ref: FolderRefSchema,
  state: z.enum(['making', 'ready', 'removing']),
  jobs: z.int(),
  ...{ branch: z.string().nullable(), base: z.string().nullable() },
  ...{ going_branch: z.string().nullable(), going_base: z.string().nullable() },
  install_state: z
    .enum(['running', 'passed', 'failed', 'timed_out', 'stopped', 'refused'])
    .nullable(),
  ...{ install_code: z.int().nullable(), install_output: z.string().nullable() },
  ...{ made_at: z.string(), used_at: z.string(), set_aside_at: z.string().nullable() },
})
export type CopyRow = z.infer<typeof RowSchema>
export interface Chat {
  jobId: string
  agentId: string
}
export interface InstallEnd {
  state: Exclude<NonNullable<CopyRow['install_state']>, 'running'>
  code: number | null
  output: string
}
type NewCopy = Pick<
  CopyRow,
  'id' | 'job_id' | 'agent_id' | 'root' | 'source' | 'chosen' | 'source_ref' | 'main'
>

const BEGAN = `UPDATE work_copies SET state = 'ready', branch = ?, base = ?, jobs = jobs + 1, used_at = ?,
  going_branch = NULL, going_base = NULL WHERE id = ?`

export function createCopyStore(db: ScoreDb, clock: () => number) {
  const now = () => new Date(clock()).toISOString()
  const run = (sql: string, ...values: (string | number | null)[]) =>
    db.tx((sqlite) => void sqlite.prepare(sql).run(...values))
  const rows = (sql: string, ...values: string[]) =>
    db.read((sqlite: DatabaseSync) =>
      sqlite
        .prepare(sql)
        .all(...values)
        .map((row) => RowSchema.parse(row)),
    )
  return {
    all: () => rows('SELECT * FROM work_copies ORDER BY made_at, id'),
    get: (id: string) => rows('SELECT * FROM work_copies WHERE id = ?', id)[0] ?? null,
    /** The one that the chat works in. */
    ofChat: ({ jobId, agentId }: Chat) =>
      rows(
        'SELECT * FROM work_copies WHERE job_id = ? AND agent_id = ? AND set_aside_at IS NULL',
        ...[jobId, agentId],
      )[0] ?? null,
    at: (root: string) => rows('SELECT * FROM work_copies WHERE root = ?', root)[0] ?? null,
    /** The chat's next job gets a new copy. False: a goal still works in this one. */
    setAside: (id: string): boolean =>
      db.tx(
        (sqlite) =>
          sqlite
            .prepare(
              `UPDATE work_copies SET set_aside_at = ? WHERE id = ? AND set_aside_at IS NULL AND NOT EXISTS (
                 SELECT 1 FROM goal_work w JOIN goals g ON g.id = w.goal_id
                 WHERE w.job_id = work_copies.job_id AND g.state != 'ended')`,
            )
            .run(now(), id).changes === 1,
      ),
    /**
     * The new copy of a goal that couldn't go on in the `old` one stands: both change places in one step, so the chat always has one
     * whole copy. False: a goal works in the old one, and nothing changed.
     */
    beganInstead: (id: string, branch: string, base: string, old: string): boolean =>
      db.tx((sqlite) => {
        const aside = sqlite
          .prepare(
            `UPDATE work_copies SET set_aside_at = ? WHERE id = ? AND set_aside_at IS NULL AND NOT EXISTS (
               SELECT 1 FROM goals g WHERE g.work_copy = work_copies.root AND g.state != 'ended')`,
          )
          .run(now(), old)
        if (aside.changes === 0) return false
        sqlite.prepare(BEGAN).run(branch, base, now(), id)
        sqlite.prepare('UPDATE work_copies SET set_aside_at = NULL WHERE id = ?').run(id)
        return true
      }),
    /** Before the file is there, and for good. */
    remember: (source: string, { place, ids }: Brought) =>
      void db.durableTx((sqlite) => {
        const add = sqlite.prepare(
          'INSERT OR IGNORE INTO work_brought (source, name, id) VALUES (?, ?, ?)',
        )
        const name = nameInCopy(place)
        for (const id of ids.length > 0 ? ids : ['']) add.run(source, name ?? '', id)
        // Brought along again, it is the person's own once more.
        if (name === null) return
        const freed = sqlite.prepare('SELECT name FROM work_freed WHERE source = ?').all(source)
        for (const { name: one } of freed)
          if (one === folded(name) || String(one).startsWith(`${folded(name)}/`))
            sqlite
              .prepare('DELETE FROM work_freed WHERE source = ? AND name = ?')
              .run(source, String(one))
      }),
    /** The person says that the file of this name is another one: it may be committed in every copy of the project from now on. */
    free: (source: string, name: string) =>
      run('INSERT OR IGNORE INTO work_freed (source, name) VALUES (?, ?)', source, folded(name)),
    /** All that was ever brought into a copy of this project, whatever became of the copy and its goal. */
    neverIn: (source: string): Never =>
      db.read((sqlite) => {
        const found = (what: 'name' | 'id') =>
          sqlite
            .prepare(
              `SELECT DISTINCT ${what} AS one FROM work_brought WHERE source = ? AND ${what} != ''`,
            )
            .all(source)
            .map(({ one }) => String(one))
        const freed = sqlite
          .prepare('SELECT name FROM work_freed WHERE source = ?')
          .all(source)
          .map(({ name }) => String(name))
        return { names: found('name'), ids: found('id'), freed }
      }),
    /** What was ever brought into copies of this project, by its name there, with the ids of its texts. */
    cameInto: (source: string): { name: string; ids: string[] }[] => {
      const found = new Map<string, string[]>()
      const all = db.read((sqlite) =>
        sqlite
          .prepare("SELECT name, id FROM work_brought WHERE source = ? AND name != '' AND id != ''")
          .all(source),
      )
      for (const { name, id } of all)
        found.set(String(name), [...(found.get(String(name)) ?? []), String(id)])
      return [...found].map(([name, ids]) => ({ name, ids }))
    },
    /** `beside`: the chat still has another one, and keeps that until this one stands. */
    making: (row: NewCopy, beside: boolean) =>
      run(
        `INSERT INTO work_copies (id, job_id, agent_id, root, source, chosen, source_ref, main, state, made_at, used_at, set_aside_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'making', ?, ?, ?)`,
        ...[row.id, row.job_id, row.agent_id, row.root, row.source, row.chosen],
        ...[row.source_ref, row.main, now(), now(), beside ? now() : null],
      ),
    /** The first job of a new copy, or the one that was being begun. */
    began: (id: string, branch: string, base: string) => run(BEGAN, branch, base, now(), id),
    going: (id: string, branch: string, base: string, chosen: string) =>
      run(
        'UPDATE work_copies SET going_branch = ?, going_base = ?, chosen = ? WHERE id = ?',
        ...[branch, base, chosen, id],
      ),
    notGoing: (id: string) =>
      run('UPDATE work_copies SET going_branch = NULL, going_base = NULL WHERE id = ?', id),
    removing: (id: string) => run("UPDATE work_copies SET state = 'removing' WHERE id = ?", id),
    /** Nothing of it was removed after all. */
    notRemoving: (id: string) => run("UPDATE work_copies SET state = 'ready' WHERE id = ?", id),
    gone: (id: string) => run('DELETE FROM work_copies WHERE id = ?', id),

    installing: (id: string) =>
      run(
        `UPDATE work_copies SET install_state = 'running', install_code = NULL, install_output = NULL,
           used_at = ? WHERE id = ?`,
        ...[now(), id],
      ),
    installed: (id: string, { state, code, output }: InstallEnd) =>
      run(
        `UPDATE work_copies SET install_state = ?, install_code = ?, install_output = ?
         WHERE id = ? AND install_state = 'running'`,
        ...[state, code, output, id],
      ),
    installOf: (source: string): string | null =>
      db.read((sqlite) => {
        const row = sqlite.prepare('SELECT command FROM work_installs WHERE source = ?').get(source)
        return row === undefined ? null : z.string().parse(row['command'])
      }),
    setInstall: (source: string, command: string | null) =>
      command === null
        ? run('DELETE FROM work_installs WHERE source = ?', source)
        : run(
            `INSERT INTO work_installs (source, command, set_at) VALUES (?, ?, ?)
             ON CONFLICT (source) DO UPDATE SET command = excluded.command, set_at = excluded.set_at`,
            ...[source, command, now()],
          ),
  }
}
export type CopyStore = ReturnType<typeof createCopyStore>
