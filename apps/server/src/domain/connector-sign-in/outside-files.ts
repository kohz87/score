import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { folderOfAgent } from '../../knowledge/memory/places.ts'
import type { CheckedCall, Place } from '../../runtimes/score/tools/types.ts'
import { meetStrangers, SourceSchema, sourcesOfJob, takeSources, type Source } from './strangers.ts'

// Words from outside in files (RT.U5-6, decision 230). A task has a context of its own, so what the chat has read doesn't reach it;
// it may still read a file that such a chat wrote. So a file is marked as a note is: whoever writes it hands its marks on, and
// whoever reads it gets them. A command may read and write anywhere in its folder, so it counts for all of it.

const RULES = 'AGENTS.md'
const RULES_MOST = 1024 * 1024
const Rows = z.array(z.object({ folder: z.string(), path: z.string(), source: SourceSchema }))

/** The path from the folder; '' for all of it, and for what can't be placed. */
function within(folder: string, path: string): string {
  const inside = path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path
  const clean = posix.normalize(inside).replace(/\/+$/, '')
  return clean === '.' || clean.startsWith('..') || clean.startsWith('/') ? '' : clean
}
const whole = (folder: string, path: string) => (path === '' ? folder : `${folder}/${path}`)
const overlap = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)

function marksOn(sqlite: DatabaseSync, folder: string, path: string) {
  const at = whole(folder, path)
  return Rows.parse(sqlite.prepare('SELECT folder, path, source FROM outside_files').all()).filter(
    (row) => overlap(at, whole(row.folder, row.path)),
  )
}

/** Null: there is none, or it can't be read as one. */
function hashOfRules(folder: string): string | null {
  try {
    const path = join(folder, RULES)
    const { size } = lstatSync(path)
    return size > RULES_MOST ? null : createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return null
  }
}

/** Only as long as the folder isn't marked as a whole: later the file may have words from outside in it already. */
function noteRules(sqlite: DatabaseSync, folder: string): void {
  if (sqlite.prepare("SELECT 1 FROM outside_files WHERE folder = ? AND path = ''").get(folder))
    return
  sqlite
    .prepare(
      'INSERT INTO outside_rules (folder, hash) VALUES (?, ?) ON CONFLICT (folder) DO UPDATE SET hash = excluded.hash',
    )
    .run(folder, hashOfRules(folder))
}

/** The job is about to write there: before it does, so that nobody can read it without the mark. */
export function markFiles(sqlite: DatabaseSync, jobId: string, folder: string, path = ''): void {
  const sources = sourcesOfJob(sqlite, jobId)
  if (!sources.length || folder === '') return
  const at = within(folder, path)
  if (at === '') noteRules(sqlite, folder)
  const add = sqlite.prepare(
    'INSERT INTO outside_files (folder, path, source) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
  )
  for (const source of sources) add.run(folder, at, source)
}

/** The job is about to read there. */
export function meetFiles(sqlite: DatabaseSync, jobId: string, folder: string, path = ''): void {
  if (folder === '') return
  takeSources(sqlite, jobId, sourcesOf(marksOn(sqlite, folder, within(folder, path))))
}
const sourcesOf = (rows: readonly { source: Source }[]): Source[] => [
  ...new Set(rows.map(({ source }) => source)),
]

/**
 * `AGENTS.md` goes into every prompt, so a mark on the whole folder alone would mark every later task there. With the content it had
 * before the folder was marked it is as clean as it was.
 */
export function meetRules(sqlite: DatabaseSync, jobId: string, folder: string): void {
  if (folder === '') return
  const rows = marksOn(sqlite, folder, RULES)
  if (!rows.length) return
  const before = sqlite.prepare('SELECT hash FROM outside_rules WHERE folder = ?').get(folder)
  const now = hashOfRules(folder)
  const same = before !== undefined && before['hash'] === now
  takeSources(
    sqlite,
    jobId,
    sourcesOf(rows.filter((row) => !(same && row.folder === folder && row.path === ''))),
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
  if (folder !== '') noteRules(sqlite, folder)
  sqlite
    .prepare('INSERT INTO program_folders (job_id, folder) VALUES (?, ?) ON CONFLICT DO NOTHING')
    .run(jobId, folder)
  meetFiles(sqlite, jobId, folder)
  meetMemory(sqlite, jobId, agentId)
}
