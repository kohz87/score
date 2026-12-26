import { posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { folderOfAgent } from '../../knowledge/memory/places.ts'
import type { CheckedCall, Place } from '../../runtimes/score/tools/types.ts'
import { changedFiles, changedSince, fileAt, filesOf } from './outside-scan.ts'
import { meetStrangers, SourceSchema, sourcesOfJob, takeSources, type Source } from './strangers.ts'

// Words from outside in files (RT.U5-6, decision 230). A task has a context of its own, so what the chat has read doesn't reach it;
// it may still read a file that such a chat wrote. So a file is marked as a note is: whoever writes it hands its marks on, and
// whoever reads it gets them. What a command or a coding program writes isn't seen: while it works, all of its folder counts, and
// when it has ended, the files that changed meanwhile. A mark goes with its file: once no such file is there, the folder is clean.

const RULES = 'AGENTS.md'
const FileRow = z.object({
  ...{ folder: z.string(), path: z.string(), source: SourceSchema, at: z.string() },
  ...{ how: z.enum(['written', 'changed']), mark: z.string().nullable() },
})
export type OutsideFile = z.infer<typeof FileRow>
const WindowRow = z.object({
  ...{ folder: z.string(), path: z.string(), job_id: z.string(), source: SourceSchema },
  ...{ at: z.string(), working: z.int() },
})

/** The path from the folder; '' for all of it, and for what can't be placed. */
function within(folder: string, path: string): string {
  const inside = path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path
  const clean = posix.normalize(inside).replace(/\/+$/, '')
  return clean === '.' || clean.startsWith('..') || clean.startsWith('/') ? '' : clean
}
const whole = ({ folder, path }: { folder: string; path: string }) =>
  path === '' ? folder : `${folder}/${path}`
const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`)
const overlap = (a: string, b: string) => inside(a, b) || inside(b, a)

const windowsOf = (sqlite: DatabaseSync) =>
  z
    .array(WindowRow)
    .parse(
      sqlite
        .prepare(
          'SELECT *, job_id IN (SELECT id FROM working_jobs) AS working FROM outside_windows',
        )
        .all(),
    )
/** '' for everywhere. */
const filesIn = (sqlite: DatabaseSync, place: string): OutsideFile[] =>
  z
    .array(FileRow)
    .parse(sqlite.prepare('SELECT * FROM outside_files').all())
    .filter((row) => place === '' || overlap(whole(row), place))

function keep(sqlite: DatabaseSync, row: OutsideFile): void {
  sqlite
    .prepare(
      `INSERT INTO outside_files (folder, path, source, at, how, mark) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET at = excluded.at, mark = excluded.mark`,
    )
    .run(row.folder, row.path, row.source, row.at, row.how, row.mark)
}

/** Work with words from outside that has ended: the files it changed are marked in place of all that it could have written. */
export function settleFolders(sqlite: DatabaseSync): void {
  for (const { folder, path, job_id, source, at, working } of windowsOf(sqlite)) {
    if (working) continue
    const one = path === '' ? null : fileAt(folder, path)
    const files = path === '' ? changedFiles(folder, at) : one && changedSince(one, at) ? [one] : []
    const how = path === '' ? 'changed' : 'written'
    for (const file of files) keep(sqlite, { ...file, folder, source, at, how })
    sqlite
      .prepare(
        'DELETE FROM outside_windows WHERE folder = ? AND path = ? AND job_id = ? AND source = ?',
      )
      .run(folder, path, job_id, source)
  }
}

/** Marks whose file is gone go with it; one that was moved inside its folder takes its mark along. */
function follow(sqlite: DatabaseSync, place: string): void {
  const gone = filesIn(sqlite, place).filter((row) => fileAt(row.folder, row.path) === null)
  const found = new Map<string, ReturnType<typeof filesOf>>()
  for (const row of gone) {
    if (!found.has(row.folder)) found.set(row.folder, filesOf(row.folder))
    const all = found.get(row.folder)
    // Too many files to look for it: it may be anywhere.
    const now = all === null ? '' : all?.find(({ mark }) => mark === row.mark)?.path
    sqlite
      .prepare('DELETE FROM outside_files WHERE folder = ? AND path = ? AND source = ?')
      .run(row.folder, row.path, row.source)
    if (now !== undefined && fileAt(row.folder, now)) keep(sqlite, { ...row, path: now })
  }
}

/** The marks that stand there now. */
function marksOn(sqlite: DatabaseSync, place: string) {
  settleFolders(sqlite)
  follow(sqlite, place)
  return [
    ...filesIn(sqlite, place),
    ...windowsOf(sqlite).filter((row) => overlap(whole(row), place)),
  ]
}

/** All of them, for the person. */
export function settledMarks(sqlite: DatabaseSync) {
  settleFolders(sqlite)
  follow(sqlite, '')
  return { files: filesIn(sqlite, ''), windows: windowsOf(sqlite) }
}

/** The job is about to write there: before it does, so that nobody can read it without the mark. */
export function markFiles(sqlite: DatabaseSync, jobId: string, folder: string, path = ''): void {
  if (folder === '') return
  const add = sqlite.prepare(
    `INSERT INTO outside_windows (folder, path, job_id, source, at)
     VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT DO NOTHING`,
  )
  for (const source of sourcesOfJob(sqlite, jobId))
    add.run(folder, within(folder, path), jobId, source)
}

function take(
  sqlite: DatabaseSync,
  jobId: string,
  rows: readonly { folder: string; source: Source }[],
) {
  if (!rows.length) return
  takeSources(sqlite, jobId, [...new Set(rows.map(({ source }) => source))])
  const from = sqlite.prepare(
    'INSERT INTO outside_folders (job_id, folder) VALUES (?, ?) ON CONFLICT DO NOTHING',
  )
  for (const { folder } of rows) from.run(jobId, folder)
}

/** The job is about to read there. */
export function meetFiles(sqlite: DatabaseSync, jobId: string, folder: string, path = ''): void {
  if (folder === '') return
  take(sqlite, jobId, marksOn(sqlite, whole({ folder, path: within(folder, path) })))
}

/**
 * `AGENTS.md` goes into every prompt, so work beside it would mark every later task there. As long as it stands as it did before
 * that work began, it is as clean as it was.
 */
export function meetRules(sqlite: DatabaseSync, jobId: string, folder: string): void {
  if (folder === '') return
  const file = fileAt(folder, RULES)
  if (!file) return
  const rows = marksOn(sqlite, whole({ folder, path: RULES }))
  take(
    sqlite,
    jobId,
    rows.filter(
      (row) => whole(row) === whole({ folder, path: RULES }) || changedSince(file, row.at),
    ),
  )
}

/** Marks for one call of a tool, before it runs. `changes`: it may write; a command that only reads doesn't. */
export function markCall(
  sqlite: DatabaseSync,
  jobId: string,
  call: CheckedCall,
  { folder }: Place,
  changes: boolean,
): void {
  switch (call.tool) {
    case 'read_file':
    case 'search_files':
      return meetFiles(sqlite, jobId, folder, call.path)
    case 'edit_file':
      // The answer shows what stands around the change.
      meetFiles(sqlite, jobId, folder, call.path)
      return markFiles(sqlite, jobId, folder, call.path)
    case 'write_file':
      return markFiles(sqlite, jobId, folder, call.path)
    case 'shell':
      meetFiles(sqlite, jobId, folder)
      return changes ? markFiles(sqlite, jobId, folder) : undefined
    default:
      return undefined
  }
}

/** What the agent remembers goes into every prompt of it. What the person took over from a suggestion is theirs and has no mark. */
export function meetMemory(sqlite: DatabaseSync, jobId: string, agentId: string): void {
  const folder = folderOfAgent(sqlite, agentId)
  if (folder === null) return
  const marked = sqlite
    .prepare(
      `SELECT DISTINCT w.id FROM outside_words w JOIN knowledge_notes n ON n.path = w.id
       WHERE w.kind = 'note' AND substr(w.id, 1, ?) = ?`,
    )
    .all(folder.length + 1, `${folder}/`)
    .map((row) => ({ kind: 'note' as const, id: String(row['id']) }))
  meetStrangers(sqlite, { jobId }, marked)
}

/** A coding program begins to work in the folder for the job. Its steps aren't Score's, so what reaches one reaches the other. */
export function programWorksIn(
  sqlite: DatabaseSync,
  { jobId, folder, agentId }: { jobId: string; folder: string; agentId: string },
): void {
  sqlite
    .prepare('INSERT INTO program_folders (job_id, folder) VALUES (?, ?) ON CONFLICT DO NOTHING')
    .run(jobId, folder)
  meetFiles(sqlite, jobId, folder)
  meetMemory(sqlite, jobId, agentId)
  markFiles(sqlite, jobId, folder)
}
