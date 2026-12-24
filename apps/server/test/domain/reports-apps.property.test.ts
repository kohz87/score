import { ReportsSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { AppSpend } from '../../src/apps/ask-report.ts'
import { reportsToCsv } from '../../src/domain/reports-csv.ts'
import { computeReports } from '../../src/domain/reports.ts'
import { input } from './reports-helpers.ts'

// What apps asked models costs money too: it is in the totals, once, and never in the numbers of an agent.
const appSpend = (index: number): fc.Arbitrary<AppSpend> =>
  fc
    .record({ known: fc.nat(5), unknown: fc.nat(3), open: fc.nat(3), cents: fc.nat(9_999) })
    .filter(({ known, unknown, open }) => known + unknown + open > 0)
    .map(({ known, unknown, open, cents }) => ({
      ...{ appId: `app-${index}`, name: `App: ${index}`, calls: known + unknown + open },
      ...{ knownTokens: known * 100, knownUsd: known ? cents / 100 : 0 },
      ...{ unknownCalls: unknown, openCalls: open },
    }))
const spends = fc.nat(4).chain((count) => fc.tuple(...Array.from({ length: count }, (_, i) => appSpend(i)))) // prettier-ignore

test('totals are those of the agents and of the apps, and nothing else of the report changes', () => {
  const without = computeReports(input)
  fc.assert(
    fc.property(spends, (apps) => {
      const report = ReportsSchema.parse(computeReports({ ...input, apps }))
      const sum = (of: (app: AppSpend) => number) => apps.reduce((all, app) => all + of(app), 0)
      const { spendUsd, spendUnknownRuns = 0, spendOpenRuns = 0, ...rest } = report.totals
      expect(spendUsd).toBeCloseTo(without.totals.spendUsd! + sum((app) => app.knownUsd), 6)
      expect(spendUnknownRuns).toBe((without.totals.spendUnknownRuns ?? 0) + sum((app) => app.unknownCalls)) // prettier-ignore
      expect(spendOpenRuns).toBe((without.totals.spendOpenRuns ?? 0) + sum((app) => app.openCalls))
      expect(without.totals).toMatchObject(rest)
      expect(report.byAgent).toEqual(ReportsSchema.parse(without).byAgent)
      expect((report.byApp ?? []).map(({ questions }) => questions)).toEqual(apps.map((app) => app.calls)) // prettier-ignore
      for (const [at, app] of apps.entries())
        expect(report.byApp![at]!.spendUsd).toBe(app.calls > app.unknownCalls + app.openCalls ? app.knownUsd : null) // prettier-ignore
      // One line each in the file, after the agents.
      const lines = (one: typeof without) => reportsToCsv(one, {}).split('\r\n').length
      expect(lines(report)).toBe(lines(without) + apps.length)
    }),
    { numRuns: 100 },
  )
})

test('the row of an app in the file', () => {
  const app = { appId: 'a', name: 'App: costs', calls: 4, knownTokens: 240, knownUsd: 0.14 }
  const report = computeReports({ ...input, apps: [{ ...app, unknownCalls: 2, openCalls: 1 }] })
  expect(reportsToCsv(report, {})).toContain('\r\nApp: costs,,4,,,0.14,2,1,,,,,,\r\n')
})
