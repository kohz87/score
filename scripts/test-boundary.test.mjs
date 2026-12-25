import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { BOTH_ENGINES, checkTestBoundary, MAX_BOTH } from './test-boundary.mjs'

const roots = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

const TESTS = 'apps/server/test/'
function check(files, allowed = [], max = allowed.length) {
  const root = mkdtempSync(join(tmpdir(), 'score-test-boundary-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, TESTS, path)), { recursive: true })
    writeFileSync(join(root, TESTS, path), text)
  }
  return checkTestBoundary(root, allowed, max).join('\n')
}

test('the real tree passes with its list, which may not grow', () => {
  // The check is skipped without the folder: a rename must not switch it off unnoticed.
  expect(existsSync(join(process.cwd(), TESTS, 'hermes'))).toBe(true)
  expect(existsSync(join(process.cwd(), 'apps/server/src/hermes'))).toBe(true)
  expect(checkTestBoundary(process.cwd())).toEqual([])
  expect(BOTH_ENGINES.length).toBe(MAX_BOTH)
  expect(MAX_BOTH).toBeLessThanOrEqual(16)
})

test('the list holds no other file than these: an entry is taken out here too, and never put in for another', () => {
  expect(BOTH_ENGINES.map(({ file }) => file).sort()).toEqual([
    'db-startup-helpers.ts',
    'desks/made-up-screen.ts',
    'domain/score-tasks/poller.property.test.ts',
    'engines/direct-only-dispatch.property.test.ts',
    'engines/hermes-beside.ts',
    'engines/hermes-guard.property.test.ts',
    'engines/own-work-helpers.ts',
    'fake/hermes-records.property.test.ts',
    'http/own-work-helpers.ts',
    'http/own-work-lists.test.ts',
    'http/shared-browser.test.ts',
    'hub/lifecycles.invariants.test.ts',
    'score-agents/one-owner.property.test.ts',
    'score-agents/score-agents-helpers.ts',
    'score/gate-rules.test.ts',
    'score/join-processes.test.ts',
  ])
})

test('a test of Score passes, and one under hermes/ may use what it likes', () => {
  const files = {
    'http/a.test.ts': "import { scoreTeam } from '../helpers/score-team.ts'\n",
    'hermes/a.test.ts': "import { FakePort } from '../../src/hermes/fake/fake-port.ts'\n",
    'hermes-copy/a.test.ts': "import { plan } from '../../src/domain/hermes-copy/plan.ts'\n",
  }
  expect(check(files)).toBe('')
})

test.each([
  ['a named import', "import { FakePort } from '../../src/hermes/fake/fake-port.ts'\n"],
  ['a type', "import type { HermesPort } from '../../src/hermes/index.ts'\n"],
  ['an import type', "type T = import('../../src/hermes/index.ts').HermesPort\n"],
  ['import()', "await import('../../src/hermes/index.ts')\n"],
  ['a mock', "vi.mock('../../src/hermes/index.ts', () => ({}))\n"],
  ['the real one behind a mock', "await vi.importActual('../../src/hermes/live/cli.ts')\n"],
  ['a file', "new URL('../../src/hermes/live/schema.sql', import.meta.url)\n"],
  ['a helper of the tests of Hermes', "import { setup } from '../hermes/bridge/helpers.ts'\n"],
])('a test of Score is refused %s', (_, text) => {
  expect(check({ 'http/a.test.ts': text })).toMatch(/http\/a\.test\.ts refers to .*belongs in/)
})

test('the list only shrinks: stale, unexplained and extra entries fail', () => {
  const both = { 'a.test.ts': "import '../src/hermes/index.ts'\n" }
  const entry = { file: 'a.test.ts', reason: 'both engines' }
  expect(check(both, [entry])).toBe('')
  expect(check({ 'a.test.ts': '' }, [entry])).toMatch(/remove it from BOTH_ENGINES/)
  expect(check(both, [{ ...entry, reason: '' }])).toMatch(/needs a reason/)
  expect(check(both, [entry], 0)).toMatch(/only shrinks/)
})
