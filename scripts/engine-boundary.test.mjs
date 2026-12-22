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

// The real list is empty since RT.R1b; the rules for an entry keep their tests with this one.
const EXAMPLE = [
  { file: `${SRC}runtimes/coding/port.ts`, name: 'HermesPort', reason: 'an example entry' },
]
const check = (root, allowed = EXAMPLE, max = 1) => checkEngineBoundary(root, allowed, max)

function project(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'score-engine-boundary-'))
  roots.push(root)
  for (const [path, text] of Object.entries({ ...CLEAN, ...extra })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

test('a clean tree passes, and the real tree passes with no allowed import', () => {
  expect(check(project())).toEqual([])
  // The check is skipped when the neutral folder is missing: a rename must not switch it off unnoticed.
  expect(existsSync(join(process.cwd(), SRC, 'domain/engine/run-records.ts'))).toBe(true)
  expect(checkEngineBoundary(process.cwd())).toEqual([])
  expect(ALLOWED).toEqual([])
  expect(MAX_ALLOWED).toBe(0)
  // Without its entry the same import is refused.
  expect(checkEngineBoundary(project()).join()).toMatch(/imports HermesPort .*must not use hermes/)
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
  expect(check(project({ [RUNTIME]: text })).join()).toMatch(/must not use hermes/)
})

test('desks/ is refused hermes/ too, even as a type', () => {
  for (const text of [
    "import { readLease } from '../../hermes/live/bot-screen-lease.ts'\n",
    "import type { HermesPort } from '../../hermes/index.ts'\n",
  ])
    expect(check(project({ [`${SRC}desks/view/x.ts`]: text })).join()).toMatch(
      /desks\/view\/x\.ts imports .*desks\/ must not use hermes/,
    )
  // The folder is skipped when it is missing: a rename must not switch the check off unnoticed.
  expect(existsSync(join(process.cwd(), SRC, 'desks/view/screens.ts'))).toBe(true)
})

test('the neutral folder is refused hermes/, directly or through another file', () => {
  const direct = { [`${SRC}domain/engine/c.ts`]: "import '../../hermes/index.ts'\n" }
  expect(check(project(direct)).join()).toMatch(/is neutral/)
  const indirect = { [`${SRC}hub/b.ts`]: "export * from '../hermes/index.ts'\n" }
  expect(check(project(indirect)).join()).toMatch(/a\.ts reaches .*is neutral/)
})

const failures = (extra) => check(project(extra)).join('\n')

test.each([
  ['an empty import', "import {} from '../../hermes/index.ts'\n"],
  ['an empty re-export', "export {} from '../../hermes/index.ts'\n"],
])('runtimes/ is refused %s', (_, text) => {
  expect(failures({ [RUNTIME]: text })).toMatch(/x\.ts imports \* from .*must not use hermes/)
})

const COMPUTED = /uses an import\(\) that is not a plain string/
test.each([
  ['import() of a variable', 'void import(path)\n', COMPUTED],
  ['import() of joined strings', "void import('../../her' + 'mes/index.ts')\n", COMPUTED],
  ['import() with a built folder', 'void import(`../../${d}/index.ts`)\n', COMPUTED],
  ['require', "const h = require('../../hermes/index.ts')\n", /uses require:/],
  ['import = require', "import h = require('../../hermes/index.ts')\n", /uses require:/],
  [
    'createRequire, renamed',
    "import { createRequire as make } from 'node:module'\nmake(import.meta.url)('../../hermes/index.ts')\n",
    /uses createRequire:/,
  ],
])('runtimes/ and the neutral walk are refused %s', (_, text, message) => {
  expect(failures({ [RUNTIME]: text })).toMatch(message)
  expect(failures({ [`${SRC}hub/b.ts`]: `export const x = 1\n${text}` })).toMatch(message)
})

test.each(['tsx', 'mts', 'cts', 'mjs', 'cjs', 'js', 'jsx'])(
  'runtimes/ .%s files are read',
  (ext) => {
    const file = { [`${SRC}runtimes/coding/y.${ext}`]: "import '../../hermes/index.ts'\n" }
    expect(failures(file)).toMatch(new RegExp(`y\\.${ext} imports .*must not use hermes`))
  },
)

test.each([
  ['domain/z.ts', 'a named re-export', "export { readRun } from '../hermes/index.ts'\n"],
  ['domain/z.ts', 'a whole re-export', "export * as h from '../hermes/index.ts'\n"],
  [
    'runtimes/coding/port.ts',
    'the allowed name',
    "export type { HermesPort } from '../../hermes/index.ts'\n",
  ],
])('%s is refused %s', (path, _, text) => {
  expect(failures({ [SRC + path]: text })).toMatch(/re-exports from .*nothing outside hermes/)
})

test('hermes/ may re-export itself', () => {
  expect(failures({ [`${SRC}hermes/more.ts`]: "export * from './index.ts'\n" })).toBe('')
})

test.each([
  ['without its extension', '../../hub/b'],
  ['as .js', '../../hub/b.js'],
  ['as a folder', '../../hub'],
])('the neutral walk is refused an import %s', (_, spec) => {
  const file = { [`${SRC}domain/engine/a.ts`]: `import { x } from '${spec}'\n` }
  expect(failures(file)).toMatch(/which is not a file/)
})

test.each([
  ['a value import', "import { HermesPort } from '../../hermes/index.ts'\n"],
  ['an inline type import', "import { type HermesPort } from '../../hermes/index.ts'\n"],
])('the allowed name is refused as %s', (_, text) => {
  const errors = failures({ [`${SRC}runtimes/coding/port.ts`]: text })
  expect(errors).toMatch(/only a type-only import/)
})

test('the allowlist only shrinks: stale, unexplained and extra entries fail', () => {
  const gone = { [`${SRC}runtimes/coding/port.ts`]: 'export {}\n' }
  expect(check(project(gone)).join()).toMatch(/remove it from the allowlist/)
  const unexplained = [{ ...EXAMPLE[0], reason: '' }]
  expect(check(project(), unexplained).join()).toMatch(/needs a reason/)
  expect(check(project(), EXAMPLE, 0).join()).toMatch(/only shrinks/)
})
