// RT.CC-10: a program that is no longer part of Score is named in one source file, `past-programs.ts` of the contract. Its
// stored rows are read through that file, so nothing else has a reason to know the name.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const WORD = /antigravity|\bagy\b/i
const ONE_PLACE = 'packages/contract/src/past-programs.ts'
/** Beside the one place: what is history, and the tests of old homes. */
const MAY = [
  /^apps\/server\/migrations\//,
  /^docs\/(?:briefs|reviews|proposals|bugs|invariants|design)\//,
  // The living documents that say what became of it.
  /^docs\/(?:API-CONTRACT|USER-GUIDE)\.md$/,
  /^docs\/(?:DECISIONS|PLAN|TASKLOG|MORNING-[\d-]+)\.md$/,
  /^CHANGELOG\.md$/,
]
const TESTS = [
  'apps/server/test/domain/coding-tokens-migration.test.ts', // a migration already released
  'apps/server/test/runtimes/coding-runtime-launches.test.ts', // the same
  'apps/server/test/runtimes/past-agents-home.test.ts',
  'apps/server/test/runtimes/past-agents.property.test.ts',
  'apps/web/src/bold/PastAgentsNews.test.tsx',
  'packages/contract/test/past-programs.test.ts',
  'scripts/past-programs-static.test.mjs',
]

// New files too: they are checked before they are committed.
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\n')
  .filter((path) => /\.(?:[cm]?[jt]sx?|json|css|html|md|py|sh|sql|ya?ml|txt|jsonl)$/.test(path))
  .filter((path) => existsSync(path))

test('the name of a past program is in one source file and in the tests of old homes', () => {
  const found = files
    .filter((path) => WORD.test(path) || WORD.test(readFileSync(path, 'utf8')))
    .filter((path) => !MAY.some((may) => may.test(path)))
  expect(found.sort()).toEqual([ONE_PLACE, ...TESTS].sort())
})
