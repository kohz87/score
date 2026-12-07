import { expect, test } from 'vitest'
import { testSteps } from './check.mjs'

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
