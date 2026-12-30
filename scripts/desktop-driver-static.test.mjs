// Decision 264, invariants NEW LD-14 and LD-18: Cua Driver is the one exception to the licence list, and only a person's press gets it.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { expect, test } from 'vitest'
import { permitted } from './license-policy.mjs'

const FOLDER = 'apps/server/src/desks/desktop/driver'
const ROUTE = 'apps/server/src/http/linux-desktop.ts'
const files = readdirSync('apps/server/src', { recursive: true })
  .filter((name) => /\.(ts|mjs)$/.test(name))
  .map((name) => join('apps/server/src', name).split(sep).join('/'))
const having = (pattern) => files.filter((path) => pattern.test(readFileSync(path, 'utf8')))

test('the licence check knows no exception for it, and still refuses every package under these licences', () => {
  for (const licence of [
    'MPL-2.0',
    'LGPL-2.1-or-later',
    'LGPL-3.0-only',
    'MIT AND MPL-2.0',
    'GPL-3.0',
  ])
    expect([licence, permitted(licence, false)]).toEqual([licence, false])
  const { approved } = JSON.parse(readFileSync('license-exceptions.json', 'utf8'))
  expect(approved.filter(({ name }) => /cua|uniffi|option-ext/i.test(name))).toEqual([])
})

test('its address stands in one file, and only the route that a person presses calls for it', () => {
  expect(having(/trycua/)).toEqual([`${FOLDER}/pin.ts`])
  expect(having(/DRIVER_PIN/).sort()).toEqual(
    [`${FOLDER}/keeper.ts`, `${FOLDER}/pin.ts`, ROUTE].sort(),
  )
  expect(having(/\bdriver\s*\??\.\s*fetch\b/)).toEqual([ROUTE])
  expect(having(/createDriverKeeper\(/).sort()).toEqual(
    [`${FOLDER}/keeper.ts`, 'apps/server/src/start-server-desks.ts'].sort(),
  )
})

test('nothing of it is in this repository', () => {
  const all = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n')
  expect(all.filter((path) => /cua-driver|\.tar\.gz$/.test(path))).toEqual([])
})
