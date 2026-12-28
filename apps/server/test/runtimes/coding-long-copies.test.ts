import fc from 'fast-check'
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { addCommand, originalOf } from '../../src/runtimes/coding/long-work/list-store.ts'
import type { Approval } from '@score/contract'
import { insertRow } from '../db-helpers.ts'
import {
  allEnded,
  answer,
  begin,
  cards,
  count,
  nothingLeft,
  untilAsked,
} from './coding-long-helpers.ts'
import { beforeEachHarness, db, say, workspace } from './coding-units-runtime-helpers.ts'

// Decision 245, invariant LS-j: what was approved for a project holds in Score's own copies of it, and in no other clone.

beforeEach(beforeEachHarness)
afterEach(nothingLeft)

const AT = '2026-12-28T00:00:00.000Z'
const COMMAND = 'du -sh build'
let made = 0
function copy(jobId: string, state = 'ready'): string {
  made += 1
  const id = `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`
  const source = realpathSync(workspace)
  const root = join(dirname(source), id)
  mkdirSync(root)
  insertRow(db.sqlite, 'work_copies', {
    ...{ id, job_id: jobId, agent_id: 'coder', root, source, chosen: workspace },
    ...{ source_ref: 'agent:coder', main: 'main', state, branch: 'b', base: 'c' },
    ...{ made_at: AT, used_at: AT },
  })
  return root
}

test('in a copy that Score made the approved command runs, and a card there offers the project', async () => {
  await begin()
  await say('@coder [long:basic]')
  await allEnded()
  const job = db.sqlite.prepare('SELECT job_id AS id FROM message_runs').get()!
  copy(String(job['id']))
  await say('@coder [long:ask]')
  const [card] = (await untilAsked()) as [Approval]
  const folder = realpathSync(workspace)
  expect(card.forAgent).toEqual({ command: COMMAND, folder, known: true })
  await answer(card.id, 'deny')
  await allEnded(2)
  db.tx((sqlite) => addCommand(sqlite, 'coder', { command: COMMAND, folder }, AT))
  await say('@coder [long:ask]')
  await allEnded(3)
  expect(cards()).toHaveLength(1)
  expect(count('coding_list_allows')).toBe(1)
})

test('property: only by Score’s record, at the same place below, and never through a link', async () => {
  await begin()
  const source = realpathSync(workspace)
  const ready = copy('one')
  const making = copy('two', 'making')
  const clone = join(dirname(source), 'clone')
  for (const root of [source, ready, making, clone])
    mkdirSync(join(root, 'sub'), { recursive: true })
  mkdirSync(join(ready, 'way'))
  symlinkSync(join(source, 'sub'), join(source, 'way'))
  fc.assert(
    fc.property(
      fc.constantFrom(source, ready, making, clone, `${ready}x`, dirname(ready)),
      fc.constantFrom('', '/sub', '/way'),
      (root, below) => {
        const folder = root + below
        const said = originalOf(db.sqlite, folder)
        if (root === ready && below !== '/way') expect(said).toBe(source + below)
        else expect(said).toBe(folder)
      },
    ),
  )
})
