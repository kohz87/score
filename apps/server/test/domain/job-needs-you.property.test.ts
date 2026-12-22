import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { taskColumn } from '../../src/hermes/live/task-model.ts'
import { h, installExchangeBudgetsHarness, reviewUntilPaused } from './exchange-budgets-helpers.ts'

// What the web's Needs you reads rely on (RT.U1-6).

installExchangeBudgetsHarness()

test('a job with no report-back has needsYou exactly while one of its exchanges is paused for the person', () => {
  const review = reviewUntilPaused()
  const set = h.db.sqlite.prepare('UPDATE exchanges SET state = ?, pause_reason = ? WHERE id = ?')
  fc.assert(
    fc.property(
      fc.constantFrom('live', 'waiting_on_agent', 'paused_budget', 'waiting_on_you', 'done'),
      fc.constantFrom(null, 'exchange_budget', 'turn_failed'),
      (state, reason) => {
        set.run(state, reason, review.id)
        const paused = reason !== null && ['paused_budget', 'waiting_on_you'].includes(state)
        expect(h.jobView().needsYou).toBe(paused)
      },
    ),
    { numRuns: 40 },
  )
})

const src = fileURLToPath(new URL('../../src/', import.meta.url))
const sources = () =>
  readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => ({ name, code: readFileSync(join(src, name), 'utf8') }))

test('only createJob inserts a job, so a named job is never made in a room on @mentions', () => {
  const inserting = sources().filter(({ code }) => /INTO\s+jobs\b/i.test(code))
  expect(inserting.map(({ name }) => name.replaceAll('\\', '/'))).toEqual([
    'domain/exchanges/job-store.ts',
  ])
})

test('the one status that carries a blocked badge is in the needs_you column', () => {
  expect(taskColumn('blocked')).toBe('needs_you')
  const model = readFileSync(join(src, 'hermes/live/task-model.ts'), 'utf8')
  expect(model).toMatch(/badge:\s*task\.status === 'blocked'/)
  expect(model.match(/: 'blocked',/g)).toHaveLength(1)
})
