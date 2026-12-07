import { expect, test } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { blocksTests, isEntry, testSteps } from './check.mjs'

test('side by side on 12+ cores the server suite gets 6 workers and web 3; otherwise the package default', () => {
  const cmd = (steps, name) => steps.find((step) => step.name === name).cmd
  const wide = testSteps(true, 14, {})
  expect(cmd(wide, 'test:server')).toBe('SCORE_TEST_WORKERS=6 pnpm --filter @score/server test')
  expect(cmd(wide, 'test:web')).toBe('SCORE_TEST_WORKERS=3 pnpm --filter @score/web test')
  for (const steps of [
    testSteps(false, 14, {}),
    testSteps(true, 8, {}),
    testSteps(true, 14, { SCORE_TEST_WORKERS: '2' }),
  ])
    for (const step of steps) expect(step.cmd).not.toContain('SCORE_TEST_WORKERS=')
})

test('the check recognises itself under a path with spaces and through a symlink (EG review)', () => {
  const root = mkdtempSync(join(tmpdir(), 'score check '))
  try {
    mkdirSync(join(root, 'my score'))
    const real = join(root, 'my score', 'check.mjs')
    writeFileSync(real, '')
    const link = join(root, 'link.mjs')
    symlinkSync(real, link)
    const url = pathToFileURL(real).href
    expect(isEntry(url, real)).toBe(true)
    expect(isEntry(url, link)).toBe(true)
    expect(isEntry(url, join(root, 'other.mjs'))).toBe(false)
    expect(isEntry(url, undefined)).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('only the steps the old chain ran before the tests keep the tests from running', () => {
  for (const name of ['lint', 'format', 'structure', 'typecheck:server', 'typecheck:web'])
    expect(blocksTests(name)).toBe(true)
  for (const name of ['test:plugin', 'test:structure', 'license'])
    expect(blocksTests(name)).toBe(false)
})
