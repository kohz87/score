import path from 'node:path'
import { expect, test } from 'vitest'
import { insertRow } from '../db-helpers.ts'
import { goalWork } from '../../src/domain/goals/work/work-view.ts'
import { AT } from './helpers.ts'
import { world } from './work-helpers.ts'

// Decision 247: a goal whose chat got another folder has a new copy. With real Git: code/copies/goal-place.test.ts.

const [ONE, TWO] = ['1', '2'].map((n) => `/copies/00000000-0000-4000-8000-00000000000${n}`) as [string, string] // prettier-ignore

test('the last goal in the copy that was replaced leads to it, and its card is told of that', async () => {
  const end = { kind: 'rounds' as const, rounds: 1 }
  const w = await world({ end }, true, [], { root: ONE })
  const copy = (root: string) =>
    insertRow(w.sqlite, 'work_copies', {
      ...{
        id: path.basename(root),
        root,
        job_id: 'job',
        agent_id: 'atlas',
        source: '/one',
        chosen: '/one',
      },
      ...{ source_ref: 'agent:atlas', main: 'main', state: 'ready', branch: 'b', base: 'b' },
      ...{ made_at: AT, used_at: AT },
    })
  copy(ONE)
  const first = w.id
  await w.endGoal()
  await w.another({ end })
  const second = w.id
  await w.endGoal()
  const of = (id: string) => {
    const { startClean, replaced } = goalWork(w.sqlite, id).copy!
    return [startClean, replaced]
  }
  expect([of(first), of(second)]).toEqual([
    [null, false],
    [null, false],
  ])
  const told = () =>
    w.sqlite.prepare("SELECT data FROM events WHERE type = 'goal.changed'").all().filter((one) => String(one['data']).includes(second)).length // prettier-ignore

  // What the copies do when the next goal begins in another folder.
  w.sqlite.prepare('UPDATE work_copies SET set_aside_at = ?').run(AT)
  const before = told()
  w.ready.root = TWO
  copy(TWO)
  await w.another({ end })
  expect([of(first), of(second), of(w.id)]).toEqual([
    [null, false],
    ['done', true],
    [null, false],
  ])
  expect(told()).toBe(before + 1)
  expect(w.errors).toEqual([])
  await w.close()
})
