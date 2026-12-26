import { TASK_NEEDS, type TaskDetail } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { taskAction, type TaskActionName } from '../../src/domain/score-tasks/actions.ts'
import { ASKS_START } from '../../src/domain/score-tasks/needs.ts'
import { project } from '../../src/domain/score-tasks/rows.ts'
import { hasBegun } from '../../src/domain/score-tasks/start.ts'
import { patchTask } from '../../src/domain/score-tasks/store.ts'
import { openingToRead } from '../../src/domain/score-tasks/waiting.ts'
import { projectedTasks } from '../../src/domain/tasks.ts'
import { possible } from '../../src/phone/api/task-moves.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'

// PLAN RT.A4: whatever state a task is in, each move that the phone offers is one that Score carries out, each thing it lets be
// changed can be changed, and what waits for the person's Start is never among the moves that need no finger.

const STATES = ['todo', 'ready', 'scheduled', 'running', 'review', 'blocked', 'done']
const NEEDS = [null, ...TASK_NEEDS.filter((kind) => !['start', 'late'].includes(kind))]
const State = fc.record({
  ...{ status: fc.constantFrom(...STATES), asks: fc.constantFrom(null, ...ASKS_START) },
  ...{ need: fc.constantFrom(...NEEDS), giver: fc.boolean(), late: fc.boolean() },
  ...{ wanted: fc.boolean(), timed: fc.boolean(), agent: fc.boolean(), outside: fc.boolean() },
})

test('every move that is offered goes through, for any task', async () => {
  const w = taskWorld()
  const { id } = w.create({ wanted: false })
  const undo = new Error('undone')
  const met = new Map<string, number>()
  const deps: Parameters<typeof possible>[2] = {
    openingFor: (sqlite, taskId) =>
      hasBegun(w.task(taskId)) ? {} : { opening: openingToRead(sqlite, w.task(taskId), true) },
  }
  /** Carried out, and taken back. */
  const goes = (work: (now: string) => void) => {
    const now = w.tick()
    try {
      w.db.tx(() => {
        work(now)
        throw undo
      })
    } catch (error) {
      if (error !== undo) throw error
    }
  }
  fc.assert(
    fc.property(State, (any) => {
      // `apply` writes a need only of what is in review or blocked.
      const need = any.status === 'review' ? 'check' : any.status !== 'blocked' ? null : any.need === 'check' ? 'problem' : any.need // prettier-ignore
      const state = { ...any, need }
      const now = w.tick()
      try {
        w.db.tx((tx) => {
          tx.prepare("DELETE FROM outside_words WHERE kind = 'task'").run()
          if (state.outside) tx.prepare("INSERT INTO outside_words (kind, id, source) VALUES ('task', ?, 'web')").run(id) // prettier-ignore
          tx.prepare(
            `UPDATE score_tasks SET status = ?1, asks_start = ?2, need = ?3, asks_giver = ?4, late_at = ?5, wanted = ?6, start_at = ?7,
               created_by = ?8, completed_at = iif(?1 = 'done', ?9, NULL) WHERE id = ?10`,
          ).run(state.status, state.asks, state.need, Number(state.giver), state.late ? now : null, Number(state.wanted), state.timed ? '2099-01-01T00:00:00.000Z' : null, state.agent ? 'lead' : 'you', now, id) // prettier-ignore
          project(tx, id, now)
        })
      } catch (error) {
        // The table itself refuses this one.
        if (!/constraint/i.test(String(error))) throw error
        return
      }
      const { sqlite } = w.db
      const task: TaskDetail = projectedTasks(sqlite, Date.parse(now), [id])[0]!
      const { moves, edits } = possible(sqlite, task, deps)
      const asksStart = task.need?.kind === 'start' || task.need?.kind === 'late'
      const free = moves.filter(({ asks }) => asks !== 'finger').map(({ action }) => action)
      if (asksStart) {
        expect(moves[0]!.asks).toBe('finger')
        for (const starts of ['start', 'start_now', 'unblock', 'restart', 'give'] as const)
          expect(free).not.toContain(starts)
        expect(edits).not.toContain('when')
      }
      expect(new Set(moves.map(({ action }) => action)).size).toBe(moves.length)
      for (const { action, asks } of moves) {
        met.set(action, (met.get(action) ?? 0) + 1)
        // A running one has no job here, and Stop is tried in `app-acts.test.ts`.
        if (asks === 'finger' || action === 'stop') continue
        if (action === 'give') goes((at) => void patchTask(sqlite, id, { assignee: 'lead', when: { kind: 'now' } }, at)) // prettier-ignore
        else goes((at) => void taskAction(sqlite, { taskId: id, action: action as TaskActionName, ...(asks === 'words' ? { text: 'Blue' } : {}) }, at)) // prettier-ignore
      }
      // To give is an edit of both, so it is offered only where both can be changed.
      if (free.includes('give')) expect(edits).toEqual(expect.arrayContaining(['who', 'when']))
      if (edits.includes('who')) goes((at) => void patchTask(sqlite, id, { assignee: 'lead' }, at))
      if (edits.includes('when')) goes((at) => void patchTask(sqlite, id, { when: { kind: 'myself' } }, at)) // prettier-ignore
      if (edits.includes('check')) goes((at) => void patchTask(sqlite, id, { check: true }, at))
    }),
    { numRuns: 3_000 },
  )
  // Each of them was among those that were tried.
  for (const action of [
    'start',
    'start_now',
    'stop',
    'unblock',
    'complete',
    'leave',
    'answer',
    'request_changes',
    'give',
    'reopen',
    'restart',
    'archive',
  ])
    // prettier-ignore
    expect(met.get(action) ?? 0, action).toBeGreaterThan(5)
  await w.close()
}, 60_000)
