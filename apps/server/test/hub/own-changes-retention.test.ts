import { expect, test } from 'vitest'
import { retireIngestKeys } from '../../src/hub/retire.ts'
import { DAY, desk as appsDesk } from '../apps/helpers.ts'
import { desk as boardsDesk } from '../domain/boards/helpers.ts'
import type { ScoreDb } from '../../src/db/index.ts'

// Each change of a board or an app has an identity of its own, so its key can never tell anything again. The sources come
// from the changes themselves, not from the list in retire.ts.
const keysOf = (db: ScoreDb) =>
  db.sqlite.prepare('SELECT source, count(*) AS n FROM ingest_keys GROUP BY source').all()

test('a day after a board was changed no key of the change is left', async () => {
  const { db, boards, board, clock } = boardsDesk()
  const id = await board()
  await boards.remove(id)
  expect(keysOf(db)).toEqual([{ source: 'boards', n: 2 }])
  retireIngestKeys(db, { now: clock.now + DAY - 1 })
  expect(keysOf(db)).toEqual([{ source: 'boards', n: 2 }])
  retireIngestKeys(db, { now: clock.now + DAY })
  expect(keysOf(db)).toEqual([])
})

test('a day after an app was changed no key of the change is left', async () => {
  const { db, apps, put, clock } = appsDesk()
  const { id } = await apps.create(put('timer.html', '<p>1</p>'))
  await apps.change(id, { name: 'Costs' })
  await apps.remove(id)
  expect(keysOf(db)).toEqual([{ source: 'apps', n: 3 }])
  retireIngestKeys(db, { now: clock.now + DAY - 1 })
  expect(keysOf(db)).toEqual([{ source: 'apps', n: 3 }])
  retireIngestKeys(db, { now: clock.now + DAY })
  expect(keysOf(db)).toEqual([])
})
