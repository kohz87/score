// EG.5: 930280d7 (2026-10-28) on a tie the chart highlights one busiest day, the most recent (two equal days showed two).
import fc from 'fast-check'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { reportAgents, reportFixture } from '../test/reports-fixtures.ts'
import { TaskFigure } from './BoldUsageTaskFigure.tsx'

afterEach(cleanup)

const day = (index: number) => `2026-03-${String(index + 1).padStart(2, '0')}`

test('exactly one day is highlighted when any day has jobs, and it is the last day with the maximum', () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 10 }),
      (counts) => {
        const report = reportFixture('30d', {
          totals: {
            ...reportFixture('30d').totals,
            tasksFinished: Math.max(
              1,
              counts.reduce((a, b) => a + b, 0),
            ),
          },
          byDay: counts.map((n, i) => ({
            date: day(i),
            perAgent: (n > 0 ? { builder: n } : {}) as Record<string, number>,
          })),
        })
        const { container, unmount } = render(<TaskFigure report={report} agents={reportAgents} />)
        const lit = container.querySelectorAll('.usage-jobs-bar--busiest')
        const max = Math.max(...counts)
        if (max === 0) expect(lit).toHaveLength(0)
        else {
          expect(lit).toHaveLength(1)
          expect(lit[0]!.parentElement!.dataset.day).toBe(day(counts.lastIndexOf(max)))
          expect(container.querySelectorAll('.usage-jobs-value')).toHaveLength(1)
        }
        unmount()
      },
    ),
    { numRuns: 40 },
  )
})

test('two equal busiest days show one highlight, on the later day', () => {
  const report = reportFixture('7d', {
    byDay: [
      { date: '2026-03-09', perAgent: { builder: 4 } },
      { date: '2026-03-10', perAgent: { builder: 1 } },
      { date: '2026-03-11', perAgent: { builder: 2, reviewer: 2 } },
    ],
  })
  const { container } = render(<TaskFigure report={report} agents={reportAgents} />)
  const lit = container.querySelectorAll('.usage-jobs-bar--busiest')
  expect(lit).toHaveLength(1)
  expect(lit[0]!.parentElement!.dataset.day).toBe('2026-03-11')
})
