import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { checkFakeBoundary, FROM_RUNTIMES } from './fake-boundary.mjs'

const roots = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

const SRC = 'apps/server/src/'
function check(files) {
  const root = mkdtempSync(join(tmpdir(), 'score-fake-boundary-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, SRC, path)), { recursive: true })
    writeFileSync(join(root, SRC, path), text)
  }
  return checkFakeBoundary(root).join()
}

test('the real tree passes, and every file that is allowed is there', () => {
  // The check is skipped without the folder: a rename must not switch it off unnoticed.
  expect(existsSync(join(process.cwd(), SRC, 'fake/team.ts'))).toBe(true)
  expect(checkFakeBoundary(process.cwd())).toEqual([])
  for (const path of FROM_RUNTIMES) expect(existsSync(join(process.cwd(), SRC, path))).toBe(true)
})

test('what fake mode is made of passes', () => {
  expect(
    check({
      'fake/a.ts':
        "import { say } from '../runtimes/score/fake-provider.ts'\nimport type { ModelRequest } from '../runtimes/score/types.ts'\nimport { createRoom } from '../domain/rooms.ts'\ndb.prepare('INSERT INTO rooms VALUES (1)')\n",
      'start-server-fake.ts': "import { x } from './fake/a.ts'\n",
    }),
  ).toBe('')
})

test.each([
  ['Hermes', "import type { T } from '../hermes/index.ts'\n", /must not use hermes/],
  ['Hermes at run time', "void import('../hermes/index.ts')\n", /must not use hermes/],
  ['a runner', "import { runTurn } from '../runtimes/score/turn.ts'\n", /no runner and no gate/],
  ['a gate', "import { gate } from '../runtimes/score/gate/gate.ts'\n", /no runner and no gate/],
  ['a value of the types', "import { x } from '../runtimes/score/types.ts'\n", /only its types/],
  ['a table', "db.exec('CREATE TABLE t (a)')\n", /makes a table/],
  ['a table for a while', "db.exec('create temp table t (a)')\n", /makes a table/],
  ['a program', "import { spawn } from 'node:child_process'\n", /opens nothing/],
  ['a connection', "import net from 'net'\n", /opens nothing/],
  ['a hidden import', 'void import(name)\n', /cannot follow/],
])('fake/ is refused %s', (_, text, why) => {
  expect(check({ 'fake/a.ts': text })).toMatch(why)
})

test('only the start of the server may use fake/', () => {
  expect(check({ 'fake/a.ts': '', 'domain/x.ts': "import { a } from '../fake/a.ts'\n" })).toMatch(
    /only the start of the server/,
  )
})
