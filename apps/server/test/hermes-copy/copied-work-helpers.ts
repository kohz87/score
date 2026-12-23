import type { ScoreDb } from '../../src/db/index.ts'
import { copiedWork } from '../../src/domain/hermes-copy/copied-work.ts'
import {
  TakenSchema,
  type HermesJob,
  type HermesTask,
  type Taken,
} from '../../src/domain/hermes-copy/types.ts'

// Moves and returns as RT.R7-4 will do them, as far as the copied work sees them.

export const hermesJob = (change: Partial<HermesJob> = {}): HermesJob => ({
  ...{ id: 'a1b2c3', name: 'Morning digest', prompt: 'Sum up yesterday.', enabled: false },
  ...{ schedule: { text: '0 9 * * *', at: null }, timezone: 'UTC', runsLeft: null, model: null },
  ...{ left: [], ...change },
})
export const hermesTask = (change: Partial<HermesTask> = {}): HermesTask => ({
  ...{ board: 'main', id: 't1', title: 'Write the notes', body: 'All of them.', status: 'todo' },
  ...{ assignee: 'builder', note: null, createdAt: '2026-10-01T08:00:00.000Z', completedAt: null },
  ...{ comments: [], waitsFor: [], left: [], ...change },
})

let moves = 0
export function moveOver(
  db: ScoreDb,
  at: string,
  work: { jobs?: HermesJob[]; tasks?: HermesTask[] },
  agentId = 'builder',
): Pick<Taken, 'jobs' | 'tasks'> {
  return db.tx((sqlite) => {
    const id = `move-${++moves}`
    const taken = copiedWork.copy(sqlite, {
      ...{ id, agentId, to: 'score', at, jobs: work.jobs ?? [], tasks: work.tasks ?? [] },
    })
    sqlite
      .prepare(
        `INSERT INTO hermes_copies (id, agent_id, to_engine, moved_at, sources, taken) VALUES (?, ?, 'score', ?, '[]', ?)`,
      )
      .run(id, agentId, at, JSON.stringify({ notes: [], skills: [], ...taken }))
    return taken
  })
}

/** The way back of the agent's open move. */
export function goBack(db: ScoreDb, at: string, agentId = 'builder'): string[] {
  return db.tx((sqlite) => {
    const open = sqlite
      .prepare('SELECT id, taken FROM hermes_copies WHERE agent_id = ? AND returned_at IS NULL')
      .get(agentId) as { id: string; taken: string }
    sqlite.prepare('UPDATE hermes_copies SET returned_at = ? WHERE id = ?').run(at, open.id)
    return copiedWork.undo(sqlite, agentId, TakenSchema.parse(JSON.parse(open.taken)), at)
  })
}
