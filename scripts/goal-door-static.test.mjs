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

test('nothing reaches the door of the runner: there is no runner yet', () => {
  expect(having(/goals\/door\.ts|['"]\.\/door\.ts['"]/).filter((path) => !path.includes('/phone'))).toEqual([]) // prettier-ignore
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
