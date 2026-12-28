import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import fc from 'fast-check'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { missingPackages } from '../../src/work-apps/packages.ts'
import {
  databasePlace as placeOf,
  databasesKept,
  forgetDatabase,
} from '../../src/work-apps/place.ts'
import { findPostgres } from '../../src/work-apps/postgres.ts'

// Decision 252: which packages of the person's folder the app is shown, and where a goal's database lies.

let top = ''
beforeEach(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'packages-')))
})
afterEach(() => rmSync(top, { recursive: true, force: true }))
const put = (path: string, mode = 0o644) => {
  mkdirSync(dirname(join(top, path)), { recursive: true })
  writeFileSync(join(top, path), '', { mode })
}

test('those the copy lacks, also of the parts of a project; no link is followed', () => {
  for (const path of ['node_modules/a/node_modules/deep/x', 'apps/web/node_modules/b/x', 'apps/own/node_modules/c/x', 'apps/only-here/node_modules/d/x', '.next/node_modules/e/x'])
    put(`person/${path}`) // prettier-ignore
  for (const path of ['apps/web/x', 'apps/own/node_modules/c/x', 'linked/x', 'away/x'])
    put(`copy/${path}`)
  mkdirSync(join(top, 'copy/node_modules'))
  symlinkSync(join(top, 'person/node_modules'), join(top, 'person/linked'))
  put('person/away/node_modules/f/x')
  rmSync(join(top, 'copy/away'), { recursive: true })
  symlinkSync(join(top, 'person/away'), join(top, 'copy/away'))
  expect(missingPackages(join(top, 'person'), join(top, 'copy'))).toEqual([
    ...['node_modules', 'apps/web/node_modules'],
  ])
})

const databasePlace = (desks: string, goalId: string, app = 'a1', left: string[] = []) =>
  placeOf(desks, goalId, app, (id) => left.includes(id))

// LW-s-11: such a goal never got its database again.
test('files that a server may still have are set aside, and go when it has gone', () => {
  const desks = join(top, 'desks')
  const { folder } = databasePlace(desks, 'goal-1', 'a1')
  writeFileSync(join(folder, 'data'), '')
  databasePlace(desks, 'goal-1', 'a2')
  // The one before has gone, so the files are for the next.
  expect(readdirSync(folder)).toEqual(['data'])
  databasePlace(desks, 'goal-1', 'a3', ['a2'])
  expect(readdirSync(folder)).toEqual([])
  const aside = join(desks, '.app-data', 'goal-1', 'aside-a2')
  expect(readdirSync(aside)).toEqual(['data'])
  databasePlace(desks, 'goal-1', 'a4', ['a2'])
  expect(existsSync(aside)).toBe(true)
  databasePlace(desks, 'goal-1', 'a5')
  expect([existsSync(aside), existsSync(folder)]).toEqual([false, true])
})

test('whatever ends or doesn’t, no app gets files that an earlier one may still use', () => {
  // Of each start: which of the earlier ones still can't be ended.
  const starts = fc.array(fc.array(fc.nat(7), { maxLength: 4 }), { minLength: 1, maxLength: 8 })
  let shared = 0
  fc.assert(
    fc.property(starts, (all) => {
      const desks = join(top, String((shared += 1)))
      // An app that has gone never comes back.
      let left = all.map((_, n) => `a${n}`)
      for (const [n, stay] of all.entries()) {
        left = left.filter((id, at) => at >= n || stay.includes(Number(id.slice(1))))
        const { folder } = databasePlace(desks, 'goal', `a${n}`, left)
        const users = readdirSync(folder)
        expect(users.filter((id) => left.includes(id))).toEqual([])
        writeFileSync(join(folder, `a${n}`), '')
      }
    }),
    { numRuns: 60 },
  )
})

test('a goal’s database has one place and one password until it is forgotten', async () => {
  const desks = join(top, 'desks')
  const first = databasePlace(desks, 'goal-1')
  expect(first.password).toMatch(/^[0-9a-f]{36}$/)
  expect(databasePlace(desks, 'goal-1')).toEqual(first)
  expect(databasePlace(desks, 'goal-2').password).not.toBe(first.password)
  for (const id of ['', '..', 'a/b', 'a.b']) expect(() => databasePlace(desks, id)).toThrow()
  await forgetDatabase(desks, 'goal-1')
  expect(databasesKept(desks)).toEqual(['goal-2'])
  expect(databasePlace(desks, 'goal-1').password).not.toBe(first.password)
})

test('the newest whole PostgreSQL of the system is taken', () => {
  expect(findPostgres(top)).toBeNull()
  for (const path of ['9/bin/initdb', '16/bin/initdb', '16/bin/postgres', '17/bin/initdb', '17/bin/postgres', '18/bin/initdb', 'x/bin/initdb'])
    put(`lib/postgresql/${path}`, 0o755) // prettier-ignore
  expect(findPostgres(top)?.bin).toBe(join(top, 'lib/postgresql/17/bin'))
})
