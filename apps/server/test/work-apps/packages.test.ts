import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { missingPackages } from '../../src/work-apps/packages.ts'
import { databasePlace, databasesKept, forgetDatabase } from '../../src/work-apps/place.ts'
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
