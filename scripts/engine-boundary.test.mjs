import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { ALLOWED, checkEngineBoundary, MAX_ALLOWED } from './engine-boundary.mjs'

const roots = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

const SRC = 'apps/server/src/'
const CLEAN = {
  [`${SRC}hermes/index.ts`]: 'export {}\n',
  [`${SRC}runtimes/coding/port.ts`]: "import type { HermesPort } from '../../hermes/index.ts'\n",
  [`${SRC}domain/engine/a.ts`]: "import { x } from '../../hub/b.ts'\n",
  [`${SRC}hub/b.ts`]: 'export const x = 1\n',
}

function project(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'score-engine-boundary-'))
  roots.push(root)
  for (const [path, text] of Object.entries({ ...CLEAN, ...extra })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

test('a clean tree passes, and the real tree passes with one allowed import', () => {
  expect(checkEngineBoundary(project())).toEqual([])
  // The check is skipped when the neutral folder is missing: a rename must not switch it off unnoticed.
  expect(existsSync(join(process.cwd(), SRC, 'domain/engine/run-records.ts'))).toBe(true)
  expect(checkEngineBoundary(process.cwd())).toEqual([])
  expect(ALLOWED.length).toBeLessThanOrEqual(MAX_ALLOWED)
  expect(MAX_ALLOWED).toBe(1)
})

const RUNTIME = `${SRC}runtimes/coding/x.ts`
test.each([
  ['a named import', "import { readRun } from '../../hermes/index.ts'\n"],
  [
    'a second name beside the allowed one',
    "import type { HermesPort, T } from '../../hermes/index.ts'\n",
  ],
  ['a multi-line type import', "import type {\n  T,\n} from '../../hermes/port.ts'\n"],
  ['a re-export', "export * from '../../hermes/index.ts'\n"],
  ['a side-effect import', "import '../../hermes/index.ts'\n"],
  ['import()', "void import('../../hermes/index.ts')\n"],
  ['an import built at run time', 'void import(`../../hermes/${name}`)\n'],
  ['an import type', "type T = import('../../hermes/index.ts').HermesPort\n"],
])('runtimes/ is refused %s', (_, text) => {
  expect(checkEngineBoundary(project({ [RUNTIME]: text })).join()).toMatch(/must not use hermes/)
})

test('the neutral folder is refused hermes/, directly or through another file', () => {
  const direct = { [`${SRC}domain/engine/c.ts`]: "import '../../hermes/index.ts'\n" }
  expect(checkEngineBoundary(project(direct)).join()).toMatch(/is neutral/)
  const indirect = { [`${SRC}hub/b.ts`]: "export * from '../hermes/index.ts'\n" }
  expect(checkEngineBoundary(project(indirect)).join()).toMatch(/a\.ts reaches .*is neutral/)
})

test('the allowlist only shrinks: stale, unexplained and extra entries fail', () => {
  const gone = { [`${SRC}runtimes/coding/port.ts`]: 'export {}\n' }
  expect(checkEngineBoundary(project(gone)).join()).toMatch(/remove it from the allowlist/)
  const unexplained = [{ ...ALLOWED[0], reason: '' }]
  expect(checkEngineBoundary(project(), unexplained).join()).toMatch(/needs a reason/)
  expect(checkEngineBoundary(project(), ALLOWED, 0).join()).toMatch(/only shrinks/)
})
