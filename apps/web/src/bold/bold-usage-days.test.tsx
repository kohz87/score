import { cleanup, render, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { reportFixture } from '../test/reports-fixtures.ts'
import { DaySpendFigure } from './BoldUsageDaySpend.tsx'
import { spendDays } from './bold-usage-model.ts'

afterEach(cleanup)

const money = (usd: number | null) => (usd === null ? 'dash' : `$${usd}`)
const date = (day: number) => `2026-03-${String(day).padStart(2, '0')}`
const day = fc.record({
  day: fc.integer({ min: 1, max: 28 }),
  runs: fc.nat(5),
  spendUsd: fc.option(fc.nat(50)),
  spendUnknownRuns: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
  spendOpenRuns: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
  spendEstimated: fc.constantFrom(true as const, undefined),
})

test('property: a day shows the trend’s own figure or says why it has none, never a made-up $0', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(day, { selector: (item) => item.day }),
      fc.uniqueArray(fc.integer({ min: 1, max: 28 })),
      (trend, shown) => {
        const report = reportFixture('30d', {
          trend: trend.map(({ day, ...item }) => ({ date: date(day), ...item })),
          byDay: shown.map((at) => ({ date: date(at), perAgent: {} })),
        })
        const { days, partial } = spendDays(report, money)
        expect(days.map((item) => item.date)).toEqual(shown.map(date))
        shown.forEach((at, index) => {
          const kept = trend.find((item) => item.day === at)
          const { value, text, note } = days[index]!
          expect(value).toBe(kept?.spendUsd ?? null)
          const [unknown, open] = [kept?.spendUnknownRuns, kept?.spendOpenRuns]
          if (value !== null) {
            expect(text).toBe(`$${value}`)
            expect(note.includes('estimated')).toBe(kept?.spendEstimated === true)
          } else if (!unknown && !open)
            expect(text).toBe(kept?.runs === 0 ? 'no runs' : 'not known')
          // What the figure leaves out is always said beside it.
          if (unknown) expect(text + note).toContain('some runs not known')
          if (open) expect(text + note).toContain(`${open} still running`)
        })
        const missing = shown.some((at) =>
          trend.some((item) => item.day === at && (item.spendUnknownRuns || item.spendOpenRuns)),
        )
        expect(partial.includes('left out')).toBe(missing)
        const older = shown.some((at) => !trend.some((item) => item.day === at))
        expect(partial.includes('30 days')).toBe(older)
      },
    ),
  )
})

test('the figure draws a bar for what is known and writes the rest in its table', () => {
  const trend = [
    { date: '2026-03-07', runs: 9, spendUsd: 99 },
    { date: '2026-03-08', runs: 2, spendUsd: 1.5 },
    { date: '2026-03-09', runs: 1, spendUsd: null },
    { date: '2026-03-10', runs: 0, spendUsd: null },
    {
      ...{ date: '2026-03-11', runs: 4, spendUsd: 4.25 },
      ...{ spendEstimated: true as const, spendUnknownRuns: 1 },
    },
  ]
  const byDay = ['2026-02-01', ...trend.slice(1).map((item) => item.date)]
  const report = reportFixture('custom', {
    trend,
    byDay: byDay.map((at) => ({ date: at, perAgent: {} })),
  })
  render(<DaySpendFigure report={report} money={money} />)
  const card = screen.getByRole('region', { name: 'Spend by day' })
  const values = [...card.querySelectorAll('.usage-jobs-value')].map((value) => value.textContent)
  expect(values).toEqual(['$1.5', '$4.25'])
  const rows = within(card).getAllByRole('row').slice(1)
  expect(rows.map((row) => row.textContent)).toEqual([
    '2026-02-01not known',
    '2026-03-08$1.5',
    '2026-03-09not known',
    '2026-03-10no runs',
    '2026-03-11$4.25 estimated · some runs not known',
  ])
  expect(card.textContent).toContain('Score keeps the days for 30 days.')
  expect(card.textContent).not.toContain('Hermes')
})
