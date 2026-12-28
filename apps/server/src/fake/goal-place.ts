import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'
import type { GoalPlace } from '../domain/goals/work/place.ts'
import { codingFolderOf } from '../engines/engine-of.ts'

// Fake mode has no box and so no Git: made-up programs work on a goal in their own folders, and what counts as a change is read from
// the files there.

const MOST = 500

function filesIn(folder: string): Map<string, string> {
  const found = new Map<string, string>()
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (found.size >= MOST || entry.name.startsWith('.')) continue
      const file = path.join(at, entry.name)
      const sum = () => createHash('sha1').update(readFileSync(file)).digest('hex')
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile()) found.set(path.relative(folder, file), sum())
    }
  }
  walk(folder)
  return found
}
const foldersOf = (sqlite: DatabaseSync, jobId: string): string[] =>
  sqlite
    .prepare('SELECT r.members FROM jobs j JOIN rooms r ON r.id = j.room_id WHERE j.id = ?')
    .all(jobId)
    .flatMap(({ members }) => JSON.parse(String(members)) as string[])
    .flatMap((agentId) => codingFolderOf(sqlite, agentId) ?? [])

export function fakeGoalPlace(db: ScoreDb): GoalPlace {
  /** What was there when the goal began, by its job. */
  const before = new Map<string, Map<string, string>>()
  const now = (jobId: string) =>
    new Map(db.read((sqlite) => foldersOf(sqlite, jobId)).flatMap((folder) => [...filesIn(folder)]))
  return {
    look: () => Promise.resolve({ notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [] }),
    make({ jobId }) {
      before.set(jobId, now(jobId))
      return Promise.resolve({ root: null, branch: null, base: null, note: null })
    },
    save({ jobId }) {
      const files = now(jobId)
      const was = before.get(jobId)
      const tree = createHash('sha1')
        .update(JSON.stringify([...files].sort()))
        .digest('hex')
      const changed = [...files].flatMap(([name, sum]) => (was?.get(name) === sum ? [] : [name]))
      return Promise.resolve({
        ...{ tree, commit: null, filesLeft: 0 },
        files: changed.map((name) => ({ path: name, added: 1, removed: 0 })),
      })
    },
    run: () => Promise.resolve({ met: false, note: 'Nothing is run in fake mode.' }),
  }
}
