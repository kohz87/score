// Decision 240, invariant LW-h: rounds, parts and ticks are written behind the runner's door alone, and no route, tool or message
// leads there. A person's acts are reached by the routes for a paired browser and by the person's own message.
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { expect, test } from 'vitest'

const ROOT = 'apps/server/src'
const files = readdirSync(ROOT, { recursive: true })
  .filter((name) => /\.ts$/.test(name))
  .map((name) => join(ROOT, name).split(sep).join('/'))
const read = new Map(
  files.map((path) => [
    path,
    readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
      .join('\n'),
  ]),
)
const having = (pattern) => files.filter((path) => pattern.test(read.get(path))).sort()

const WORK = `${ROOT}/domain/goals/work`
test('only the runner reaches its door', () => {
  const uses = having(/goals\/door\.ts|['"]\.\.?\/door\.ts['"]/)
  expect(uses.filter((path) => !path.includes('/phone'))).toEqual(
    ['own-parts', 'read-step', 'round-end', 'runner', 'turns'].map((name) => `${WORK}/${name}.ts`),
  )
})
test('only the runner gives a turn for a goal and says something in its chat', () => {
  expect(having(/kind: 'goal_note'/)).toEqual([`${WORK}/turns.ts`])
  expect(having(/\b(?:giveTurn|giveDraftTurn)\(/)).toEqual(
    ['drafter', 'runner', 'turns'].map((name) => `${WORK}/${name}.ts`),
  )
})
test('only the runner’s own files write what works on a goal, and a chat that is deleted', () => {
  const tables =
    /(?:INSERT (?:OR IGNORE )?INTO|UPDATE|DELETE FROM) goal_(?:work|steps|rooms|words|round_ends)\b/
  expect(having(tables).filter((path) => !path.startsWith(`${WORK}/`))).toEqual([
    `${ROOT}/domain/room-delete.ts`,
  ])
})
test('only the door ticks a line, begins a round and gives a part', () => {
  expect(having(/INSERT INTO goal_(?:ticks|rounds|parts)/)).toEqual([
    `${ROOT}/domain/goals/door.ts`,
  ])
})
test('only the store and the acts write goals', () => {
  expect(having(/(?:INSERT INTO|UPDATE|DELETE FROM) goals?(?:_orders)?\b/)).toEqual([
    `${ROOT}/domain/goals/acts.ts`,
    `${ROOT}/domain/goals/store.ts`,
  ])
})
test('a person’s acts are reached from their routes and from their own message', () => {
  expect(having(/goals\/acts\.ts/)).toEqual([
    // "Start clean" ends a paused goal (decision 247).
    `${ROOT}/http/goal-work.ts`,
    `${ROOT}/http/goals.ts`,
    `${ROOT}/http/rooms/post-goal.ts`,
  ])
  expect(having(/post-goal\.ts/)).toEqual([`${ROOT}/http/rooms/post-message.ts`])
})
test('a goal ends without its person or runner only when its agent leaves the team', () => {
  expect(having(/\bendGoalsOf\b/)).toEqual([
    `${ROOT}/domain/goals/at-work.ts`,
    `${ROOT}/domain/score-agents/lifecycle.ts`,
    `${ROOT}/runtimes/coding/removal.ts`,
  ])
})
test('only a message of the person is stored with a goal in it', () => {
  expect(having(/kind: 'goal'/)).toEqual([`${ROOT}/http/rooms/post-goal.ts`])
})
