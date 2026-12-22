import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkLedgers } from './ledger-check.mjs'

let root
const bugs = (...rows) =>
  writeFileSync(
    join(root, 'docs/bugs/v2.md'),
    ['| # | Bug | Commit | Test |', '|---|---|---|---|', ...rows, ''].join('\n'),
  )
const invariants = (...rows) =>
  writeFileSync(
    join(root, 'docs/invariants/v2-runtime.md'),
    ['| # | Invariant | Where | Status | Evidence |', '|---|---|---|---|---|', ...rows, ''].join(
      '\n',
    ),
  )

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ledger-check-'))
  for (const dir of ['docs/bugs', 'docs/invariants', 'src']) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  writeFileSync(join(root, 'src/a.test.ts'), '')
  bugs()
  invariants()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the v2 lists of bugs and invariants', () => {
  it('accepts empty lists and complete rows', () => {
    expect(checkLedgers(root)).toEqual([])
    bugs(
      '| 1 | Lost text | abc123 | `src/a.test.ts` |',
      '| 2 | Odd gap | abc124 | none: visual only |',
    )
    invariants('| 1 | One \\| two | src | PROVEN (types) | `src/a.test.ts` |')
    expect(checkLedgers(root)).toEqual([])
  })

  it('refuses a bug without a real test or a reason', () => {
    bugs('| 1 | A | c | `src/gone.test.ts` |', '| 2 | B | c | later |', '| 3 | C | c | none: |')
    expect(checkLedgers(root)).toHaveLength(3)
  })

  it.each(['TESTED', 'PROVEN', 'PROVEN (by hand)', 'COUNTEREXAMPLE', 'proven (types)'])(
    'refuses the status %s',
    (status) => {
      invariants(`| 1 | A | src | ${status} | \`src/a.test.ts\` |`)
      expect(checkLedgers(root)).toEqual([expect.stringContaining('unknown status')])
    },
  )

  it('refuses missing columns, repeated numbers and a missing list', () => {
    invariants('| 1 | A | src | PROPERTY-TESTED |')
    expect(checkLedgers(root)).toEqual([expect.stringContaining('5 filled columns')])
    invariants()
    bugs('| 1 | A | c | `src/a.test.ts` |', '| 1 | B | c | `src/a.test.ts` |')
    expect(checkLedgers(root)).toEqual([expect.stringContaining('listed twice')])
    rmSync(join(root, 'docs/bugs/v2.md'))
    expect(checkLedgers(root)).toEqual([expect.stringContaining('is missing')])
  })
})
