import { expect, test } from 'vitest'
import {
  badgeOf,
  columnOf,
  nextState,
  refusal,
  TASK_MOVES,
  TASK_STATES,
  type TaskState,
} from '../../../src/domain/score-tasks/states.ts'

// R5-4b. The table, written by hand a second time: one row per state, one word per move in the order of MOVES.
// `-` refused; `go` ready when wanted and nothing is open, else todo; `ask` ready when nothing is open, else todo
// (somebody asks for the work with this very move); `run` running, refused while something is open; `end` done, review or blocked, as
// its agent said (RT.U5-6).
const MOVES =
  'start begin finish fail block unblock request_review request_changes reopen restart complete archive park unpark depend free stop answer leave'
const EXPECTED: Record<TaskState, string> = {
  todo: 'ask - - - blocked - review - - - done archived scheduled - go go - - todo',
  ready: 'ask run - - blocked - review - - - done archived scheduled - go go - - -',
  scheduled:
    'scheduled - - - blocked - review - - - done archived - go scheduled scheduled - - scheduled',
  running: '- - end blocked - - - - - - - - - - - - todo - -',
  review: '- - - - blocked - - ask todo - done archived - - review review - - -',
  blocked: '- - - - - ask review ask todo - done archived - - blocked blocked - ask todo',
  done: '- - - - - - - ask todo ask - archived - - - - - - -',
  archived: '- - - - - - - - - - - - - - - - - - -',
}
const FACTS = [true, false].flatMap((open) =>
  [true, false].flatMap((wanted) =>
    (['done', 'check', 'needs', undefined] as const).map((ends) => ({ open, wanted, ends })),
  ),
)

function expected(from: TaskState, move: string, facts: (typeof FACTS)[number]) {
  const word = EXPECTED[from].split(' ')[MOVES.split(' ').indexOf(move)]!
  if (word === '-') return null
  if (word === 'go') return facts.wanted && !facts.open ? 'ready' : 'todo'
  if (word === 'ask') return facts.open ? 'todo' : 'ready'
  if (word === 'run') return facts.open ? null : 'running'
  // Without a clear word a person looks.
  if (word === 'end')
    return ({ done: 'done', check: 'review' } as const)[facts.ends as 'done'] ?? 'blocked'
  return word
}

test('every state, move and fact leads where the hand-written table says', () => {
  expect([...TASK_MOVES]).toEqual(MOVES.split(' '))
  expect(Object.keys(EXPECTED)).toEqual([...TASK_STATES])
  let checked = 0
  for (const from of TASK_STATES)
    for (const move of TASK_MOVES)
      for (const facts of FACTS) {
        expect(nextState(from, move, facts), `${from} ${move} ${JSON.stringify(facts)}`).toBe(
          expected(from, move, facts),
        )
        checked++
      }
  expect(checked).toBe(8 * 19 * 16)
})

test('every state but archived can reach done, and nothing leaves archived', () => {
  for (const from of TASK_STATES) {
    const seen = new Set<TaskState>([from])
    for (const state of seen)
      for (const move of TASK_MOVES)
        for (const facts of FACTS) {
          const to = nextState(state, move, facts)
          if (to) seen.add(to)
        }
    if (from === 'archived') expect([...seen]).toEqual(['archived'])
    else expect(seen.has('done'), from).toBe(true)
  }
})

test('nothing becomes ready that nobody started, or while something it waits for is open', () => {
  for (const from of TASK_STATES)
    for (const move of TASK_MOVES)
      for (const facts of FACTS)
        if (nextState(from, move, facts) === 'ready') {
          expect(facts.open).toBe(false)
          expect(
            facts.wanted ||
              ['start', 'unblock', 'request_changes', 'restart', 'answer'].includes(move),
            `${from} ${move}`,
          ).toBe(true)
        }
})

test('columns, badges and refusals', () => {
  expect(TASK_STATES.map(columnOf)).toEqual([
    'planned',
    'planned',
    'planned',
    'working',
    'in_review',
    'needs_you',
    'done',
    'done',
  ])
  expect(badgeOf('blocked', ['T-1'])).toEqual({ kind: 'blocked', label: 'Blocked' })
  expect(badgeOf('todo', [])).toBeNull()
  expect(badgeOf('ready', ['T-1'])).toBeNull()
  expect(badgeOf('todo', ['T-1', 'T-2', 'T-3', 'T-4'])).toEqual({
    kind: 'starts_after',
    label: 'Starts after T-1, T-2 and 2 more',
  })
  expect(refusal('running', 'block')).toBe('Stop the run first.')
  expect(refusal('done', 'complete')).toBe('This task is already done.')
  expect(refusal('ready', 'unblock')).toBe('This task isn’t blocked.')
  for (const from of TASK_STATES)
    for (const move of TASK_MOVES) expect(refusal(from, move)).toMatch(/\.$/)
})

// RT.U1-40: what a person does with a card, column by column. `by hand`: every move but the ones work itself makes.
test('a task that is worked on takes no move by hand, and done work begins again only when somebody asks for just that', () => {
  const byWork = ['finish', 'fail', 'stop']
  for (const move of TASK_MOVES)
    for (const facts of FACTS) {
      if (!byWork.includes(move)) expect(nextState('running', move, facts), move).toBeNull()
      const to = nextState('done', move, facts)
      if (to !== null)
        expect(['reopen', 'restart', 'request_changes', 'archive'], move).toContain(move)
      if (to === 'ready') expect(['restart', 'request_changes']).toContain(move)
    }
  for (const from of ['done', 'review', 'blocked'] as const)
    for (const facts of FACTS) expect(nextState(from, 'reopen', facts)).toBe('todo')
})
