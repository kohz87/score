import { NEED_BUTTONS, TASK_NEEDS, type TaskNeedKind, type TaskSummary } from '@score/contract'
import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  BOARD_PLACES,
  boardColumn,
  buttonMove,
  cardButtons,
  cardLine,
  dropHint,
  dropRefusal,
  elapsedLabel,
  filterTasks,
  groupTasks,
  inNeedsBlock,
  isFinished,
  moveTo,
  placeOf,
  progressPercent,
  roomChoices,
  taskChat,
  taskMoves,
} from './bold-tasks-model.ts'
import { needsPerson } from './room/task-queries.ts'

function task(id: string, patch: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    key: id.toUpperCase(),
    title: id,
    column: 'working',
    hermesStatus: 'running',
    assignee: 'builder',
    reviewer: null,
    roomId: null,
    badge: null,
    progress: null,
    elapsedSec: null,
    note: null,
    updatedAt: '2026-11-02T10:00:00.000Z',
    ...patch,
  }
}

test('a blocked task sits in Needs you; a finished one stays done', () => {
  expect(boardColumn(task('a', { badge: { kind: 'blocked', label: 'Stuck' } }))).toBe('needs_you')
  expect(boardColumn(task('b', { column: 'done', badge: { kind: 'blocked', label: 'x' } }))).toBe(
    'done',
  )
  expect(boardColumn(task('c', { column: 'in_review' }))).toBe('in_review')
})

test('columns list the newest change first', () => {
  const grouped = groupTasks([
    task('old', { updatedAt: '2026-11-01T10:00:00.000Z' }),
    task('new', { updatedAt: '2026-11-02T10:00:00.000Z' }),
  ])
  expect(grouped.doing.map((item) => item.id)).toEqual(['new', 'old'])
})

test('filters by agent and room', () => {
  const tasks = [
    task('a', { assignee: 'builder', roomId: 'r1' }),
    task('b', { assignee: 'lead', roomId: 'r2' }),
  ]
  expect(filterTasks(tasks, { agent: 'lead', room: null }).map((item) => item.id)).toEqual(['b'])
  expect(filterTasks(tasks, { agent: null, room: 'r1' }).map((item) => item.id)).toEqual(['a'])
  expect(filterTasks(tasks, { agent: null, room: null })).toHaveLength(2)
})

test('the room filter needs two rooms', () => {
  expect(roomChoices([task('a', { roomId: 'r1' }), task('b', { roomId: null })])).toEqual([])
  expect(roomChoices([task('a', { roomId: 'r1' }), task('b', { roomId: 'r2' })])).toEqual([
    'r1',
    'r2',
  ])
})

test('elapsed time and progress read plainly', () => {
  expect(elapsedLabel(task('a', { elapsedSec: 840 }))).toBe('14 min')
  expect(elapsedLabel(task('b', { column: 'planned' }))).toBe('queued')
  expect(elapsedLabel(task('c'))).toBe('')
  expect(progressPercent(task('d', { progress: 0.6 }))).toBe(60)
  expect(progressPercent(task('e'))).toBeNull()
})

test('"In review" stands in Doing', () => {
  expect(placeOf(task('a', { column: 'in_review' }))).toBe('doing')
  expect(groupTasks([task('a', { column: 'in_review' }), task('b')]).doing).toHaveLength(2)
})

test('a task’s chat is its room, else the direct chat with its agent, else none', () => {
  const agents = [{ id: 'builder' }] as Parameters<typeof taskChat>[1]
  expect(taskChat(task('a', { roomId: 'r 1' }), agents)).toBe('/b?room=r%201')
  expect(taskChat(task('b'), agents)).toBe('/b?with=builder')
  expect(taskChat(task('c', { assignee: 'gone' }), agents)).toBeNull()
  expect(taskChat(task('d', { assignee: null }), agents)).toBeNull()
})

const need = (kind: TaskNeedKind) => ({ kind, why: 'It has a question for you.', choices: [] })
/** As the server sends a task that needs something. */
const asking = (kind: TaskNeedKind) =>
  task('t', {
    ...{ by: 'score', need: need(kind) },
    ...(kind === 'check'
      ? { column: 'in_review', hermesStatus: 'review' }
      : { column: 'needs_you', hermesStatus: kind === 'start' ? 'todo' : 'blocked' }),
  })
test('U5-6f: whatever a task needs, it stands in Needs you with a button for exactly that, and none of it moves it there', () => {
  for (const kind of TASK_NEEDS) {
    const item = asking(kind)
    expect(placeOf(item), kind).toBe('needs_you')
    const buttons = cardButtons(item)
    expect(buttons[0], kind).toBe(NEED_BUTTONS[kind][0])
    for (const button of buttons) {
      const move = buttonMove(item, button)
      expect(move, `${kind} ${button}`).toBeDefined()
      expect(move!.to).not.toBe('needs_you')
    }
    // One place for each button in the details.
    const below = taskMoves(item).filter((move) => !inNeedsBlock(item, move))
    for (const move of below) expect(NEED_BUTTONS[kind]).not.toContain(move.action)
  }
})
test('U5-6f: a plain success stands in Done and offers nothing on its card', () => {
  const done = task('a', { by: 'score', column: 'done', hermesStatus: 'done', resultNew: true })
  expect([placeOf(done), cardButtons(done), needsPerson(done)]).toEqual(['done', [], false])
})
test('a question that is with the agent that gave the task is no work to stop', () => {
  const asks = task('a', {
    ...{ by: 'score', column: 'working', hermesStatus: 'blocked' },
    badge: { kind: 'asks_giver', label: 'Asks the agent that gave it' },
  })
  expect(placeOf(asks)).toBe('doing')
  expect(taskMoves(asks).map(({ action }) => action)).toEqual(['leave', 'complete'])
})

const anyTask = fc
  .record({
    column: fc.constantFrom('planned', 'working', 'in_review', 'needs_you', 'done' as const),
    hermesStatus: fc.constantFrom('todo', 'ready', 'running', 'review', 'blocked', 'done'),
    badge: fc.constantFrom(
      null,
      { kind: 'blocked' as const, label: 'x' },
      { kind: 'triage' as const, label: 'x' },
    ),
    by: fc.constantFrom('score', 'hermes', undefined),
  })
  .map((patch) => task('t', patch as Partial<TaskSummary>))

test('for any task: it stands in one place, and only a real move is offered', () => {
  fc.assert(
    fc.property(anyTask, (item) => {
      const here = placeOf(item)
      const grouped = groupTasks([item])
      expect(BOARD_PLACES.filter(({ id }) => grouped[id].length === 1).map(({ id }) => id)).toEqual(
        [here],
      )
      expect(moveTo(item, here)).toBeUndefined()
      const actions = taskMoves(item).map((move) => move.action)
      // Hermes has no word for any of these.
      if (item.by !== 'score') {
        if (item.column === 'done') expect(actions).toEqual([])
        for (const own of ['reopen', 'restart', 'stop']) expect(actions).not.toContain(own)
      }
      // The server refuses every move of a task that is worked on.
      if (item.by === 'score' && here === 'doing')
        for (const move of taskMoves(item))
          expect(move.asks).toBe(item.hermesStatus === 'blocked' ? undefined : 'stop')
      if (actions.includes('unblock')) expect(item.hermesStatus).toBe('blocked')
    }),
    { numRuns: 300 },
  )
})

test('a finished task of Score’s waits in Needs you and can be ended, sent back or put back', () => {
  const finished = task('a', { by: 'score', column: 'in_review', hermesStatus: 'review' })
  expect(placeOf(finished)).toBe('needs_you')
  expect(taskMoves(finished).map((move) => [move.action, move.label])).toEqual([
    ['complete', 'Looks good'],
    ['request_changes', 'Ask for a change'],
    ['reopen', 'Put back in To do'],
  ])
  expect(cardLine(finished)).toBe('Finished: look at it')
  expect(placeOf(task('b', { column: 'in_review' }))).toBe('doing')
})

test('the card says why a Score task waits, in the server’s words, and nothing twice', () => {
  const score = { by: 'score', note: 'The key was refused.' } as const
  expect(cardLine(task('a', { ...score, column: 'needs_you', hermesStatus: 'blocked' }))).toBe(
    'The key was refused.',
  )
  expect(cardLine(task('b', { ...score, column: 'working' }))).toBe('')
  expect(cardLine(task('c', { column: 'planned', note: 'Hermes said' }))).toBe('')
})

test('for any task and column: a drop either is a move the menu has too, or is refused with a reason', () => {
  fc.assert(
    fc.property(anyTask, (item) => {
      for (const { id } of BOARD_PLACES) {
        const move = moveTo(item, id)
        const refused = dropRefusal(item, id)
        if (id === placeOf(item)) expect([move, refused]).toEqual([undefined, null])
        else expect(move === undefined).toBe(refused !== null)
        // No drag answers what waits for the person.
        if (move && placeOf(item) === 'needs_you')
          expect(isFinished(item) || item.hermesStatus === 'blocked').toBe(true)
        if (refused) expect(refused).toMatch(/^[A-Z].{10,75}\.$/)
        if (move) expect(dropHint(move)).not.toBe('')
        // Every place a Score task can stand in lets it go everywhere, but for an open question; what has begun goes to Needs
        // you by itself only.
        if (item.by === 'score' && refused && placeOf(item) !== 'needs_you')
          expect(id).toBe('needs_you')
      }
    }),
    { numRuns: 300 },
  )
})
