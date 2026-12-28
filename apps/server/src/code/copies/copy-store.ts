import type { DatabaseSync } from 'node:sqlite'
import { FolderRefSchema } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'

// The rows of `work_copies` and `work_installs` (decision 239).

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
  ...{ made_at: z.string(), used_at: z.string() },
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
    ofChat: ({ jobId, agentId }: Chat) =>
      rows('SELECT * FROM work_copies WHERE job_id = ? AND agent_id = ?', jobId, agentId)[0] ??
      null,
    making: (row: NewCopy) =>
      run(
        `INSERT INTO work_copies (id, job_id, agent_id, root, source, chosen, source_ref, main, state, made_at, used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'making', ?, ?)`,
        ...[row.id, row.job_id, row.agent_id, row.root, row.source, row.chosen],
        ...[row.source_ref, row.main, now(), now()],
      ),
    /** The first job of a new copy, or the one that was being begun. */
    began: (id: string, branch: string, base: string) =>
      run(
        `UPDATE work_copies SET state = 'ready', branch = ?, base = ?, jobs = jobs + 1, used_at = ?,
           going_branch = NULL, going_base = NULL WHERE id = ?`,
        ...[branch, base, now(), id],
      ),
    going: (id: string, branch: string, base: string, chosen: string) =>
      run(
        'UPDATE work_copies SET going_branch = ?, going_base = ?, chosen = ? WHERE id = ?',
        ...[branch, base, chosen, id],
      ),
    notGoing: (id: string) =>
      run('UPDATE work_copies SET going_branch = NULL, going_base = NULL WHERE id = ?', id),
    removing: (id: string) =>
      run(
        "UPDATE work_copies SET state = 'removing', going_branch = NULL, going_base = NULL WHERE id = ?",
        id,
      ),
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
