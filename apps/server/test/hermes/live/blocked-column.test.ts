import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { taskColumn } from '../../../src/hermes/live/task-model.ts'

// What the web's Needs you relies on (RT.U1-6); the rest of it: domain/job-needs-you.property.test.ts.
test('the one status that carries a blocked badge is in the needs_you column', () => {
  expect(taskColumn('blocked')).toBe('needs_you')
  const model = readFileSync(
    new URL('../../../src/hermes/live/task-model.ts', import.meta.url),
    'utf8',
  )
  expect(model).toMatch(/badge:\s*task\.status === 'blocked'/)
  expect(model.match(/: 'blocked',/g)).toHaveLength(1)
})
