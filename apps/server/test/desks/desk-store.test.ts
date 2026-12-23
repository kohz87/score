import { expect, test } from 'vitest'
import { createDeskStore } from '../../src/desks/desk-store.ts'
import { migrated, NOW } from '../engines/engines-helpers.ts'

test('a row holds the process, its start, the boot and the unit until it is gone; a desk has one open row', () => {
  const db = migrated()
  let boot: string | null = 'boot-1'
  const store = createDeskStore(
    db,
    () => Date.parse(NOW),
    () => boot,
  )
  const row = {
    id: 'a',
    desk: 'shared',
    process: { pid: 7, startTime: '99' },
    unit: 'made-up.scope',
  }
  store.made(row)
  const { unit, ...open } = row
  expect(store.open()).toEqual([{ ...open, bootId: 'boot-1' }])
  expect(db.sqlite.prepare('SELECT unit, gone_at FROM score_desks').get()).toEqual({
    unit,
    gone_at: null,
  })
  expect(() => store.made({ ...row, id: 'b' })).toThrow()
  store.made({ ...row, id: 'c', desk: 'lead' })
  boot = null
  expect(() => store.made({ ...row, id: 'd', desk: 'builder' })).toThrow('when it was started')
  boot = 'boot-2'
  store.gone('a')
  store.gone('a')
  expect(store.open().map(({ id }) => id)).toEqual(['c'])
  store.made({ ...row, id: 'e' })
  expect(store.open()).toHaveLength(2)
})
