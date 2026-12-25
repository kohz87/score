import type { CodingAgentsReport } from '@score/contract'
import { cleanup, render, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { reportAgents, reportFixture } from '../test/reports-fixtures.ts'
import {
  apiPriceInWords,
  apiPriceText,
  codingByAgent,
  formatTokens,
  noPriceText,
  withoutTokensText,
} from './bold-usage-coding.ts'
import { ByAgentTable } from './BoldUsageAgentTable.tsx'
import { CodingAgentsCard } from './BoldUsageCodingAgents.tsx'
import { DaySpendFigure } from './BoldUsageDaySpend.tsx'
import { ModelSpendFigure } from './BoldUsageModelSpend.tsx'
import { SpendFigure } from './BoldUsageSpendFigure.tsx'

// RT.U1-36: coding agents by tokens, at API prices. Never an amount without ≈, never one added to what was billed.

afterEach(cleanup)

const money = (usd: number | null) => (usd === null ? '—' : `$${usd.toFixed(2)}`)
const row = {
  ...{ agentId: 'builder', runtime: 'codex' as const, runs: 3 },
  ...{ tokensIn: 1_200_000, tokensCached: 760_000, tokensOut: 940, usd: 4.1 },
}
const other = {
  ...{ agentId: 'reviewer', runtime: 'claude-code' as const, runs: 1 },
  ...{ tokensIn: 5000, tokensCached: null, tokensOut: 90, usd: null },
}
const coding: CodingAgentsReport = { usd: 4.1, rows: [row, other] }
const card = (report: CodingAgentsReport) => {
  render(
    <MemoryRouter>
      <CodingAgentsCard coding={report} agents={reportAgents} money={money} />
    </MemoryRouter>,
  )
  return screen.getByRole('region', { name: 'Coding agents' })
}

test('the card: a row for each agent with its tokens, and ≈ before every amount', () => {
  const region = card(coding)
  const cells = within(region)
    .getAllByRole('row')
    .slice(1)
    .map((line) => [...line.children].map((cell) => cell.textContent))
  expect(cells).toEqual([
    ['Builder', 'Codex', '3', '1.2M', '760K', '940', '', '≈ $4.10'],
    ['Reviewer', 'Claude Code', '1', '5K', '—', '90', '', 'no price'],
  ])
  expect(region.querySelector('.usage-coding-total')!.textContent).toBe('≈ $4.10')
  expect(region.textContent).toContain('You pay your plan, not this amount.')
  expect(region.textContent).not.toMatch(/billed|spent|At most:|Not counted/)
  expect(within(region).queryByRole('link')).toBeNull()
})

test('the card says what is missing, and leads to the prices', () => {
  const region = card({
    ...{ usd: 4.1, atMost: true },
    rows: [
      { ...row, atMost: true, noTokenRuns: 1 },
      { ...other, openRuns: 2 },
    ],
    noPrice: [
      { model: null, runs: 1 },
      { model: 'example-large', runs: 2 },
    ],
  })
  expect(within(region).getAllByText('≈ $4.10 at most')).toHaveLength(2)
  expect(region.textContent).toContain('At most: for some runs nobody knows what was cached')
  expect(region.textContent).toContain('Not counted: 1 run gave no tokens, 2 runs still going.')
  expect(region.textContent).toContain(
    'No price for 1 run whose model isn’t known, example-large (2 runs).',
  )
  expect(within(region).getByRole('link').getAttribute('href')).toBe('/b/settings/connections')
})

const codingReport = () => {
  const base = reportFixture('7d')
  const [builder, reviewer] = base.byAgent
  return reportFixture('7d', {
    // Both kinds under one id, and one agent with nothing but its program.
    byAgent: [
      { ...builder!, spendUsd: 2 },
      { ...reviewer!, spendUsd: null, runtime: 'claude-code' },
    ],
    codingAgents: coding,
  })
}

test('by agent: what was billed and what was used stand apart, and no price is no $0', () => {
  const report = codingReport()
  render(<SpendFigure report={report} agents={reportAgents} money={money} />)
  const list = screen.getByRole('region', { name: 'By agent' })
  expect(
    [...list.querySelectorAll('.usage-spend-value')].map((value) => value.textContent),
  ).toEqual(['≈ $4.10', '$2.00', 'no price'])
  render(<ByAgentTable report={report} agents={reportAgents} money={money} />)
  const table = screen.getByRole('table', { name: 'Work by agent' })
  expect([...table.querySelectorAll('[data-l="Cost"]')].map((cell) => cell.textContent)).toEqual([
    '$2.00 · ≈ $4.10 at API prices',
    'no price',
  ])
})

test('an agent that was billed and used a program without a price has one row (RT.R3-30)', () => {
  const report = { ...codingReport(), codingAgents: { usd: null, rows: [{ ...row, usd: null }] } }
  render(<SpendFigure report={report} agents={reportAgents} money={money} />)
  const list = screen.getByRole('region', { name: 'By agent' })
  const values = [...list.querySelectorAll('.usage-spend-value')].map((value) => value.textContent)
  expect(values.filter((value) => value === '$2.00')).toHaveLength(1)
  expect(values).not.toContain('no price')
  render(<ByAgentTable report={report} agents={reportAgents} money={money} />)
  expect(screen.getByRole('table', { name: 'Work by agent' }).textContent).not.toContain('no price')
})

test('by model: the same model billed and used has two rows', () => {
  render(
    <ModelSpendFigure
      models={[
        { model: 'example-large', spendUsd: 3, atApiPrices: true, atMost: true },
        { model: 'example-large', spendUsd: 1 },
      ]}
      money={money}
    />,
  )
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'example-large≈ $3.00 at most',
    'example-large$1.00',
  ])
})

test('by day: two parts to one scale, each with its own amount and never a sum of both', () => {
  const trend = [
    { date: '2026-03-09', runs: 2, spendUsd: 1, codingUsd: 3 },
    { date: '2026-03-10', runs: 1, spendUsd: 2 },
    { date: '2026-03-11', runs: 1, spendUsd: 0, codingUsd: 0.5, codingAtMost: true as const },
  ]
  const byDay = trend.map(({ date }) => ({ date, perAgent: {} }))
  render(<DaySpendFigure report={reportFixture('7d', { trend, byDay })} money={money} />)
  const region = screen.getByRole('region', { name: 'Spend by day' })
  const height = (part: string) =>
    [...region.querySelectorAll<HTMLElement>(`[data-part="${part}"]`)].map((bar) =>
      Number.parseFloat(bar.style.height),
    )
  expect(height('bar')).toEqual([35, 70, 0])
  expect(height('coding')).toEqual([105, 17.5])
  expect(region.textContent).not.toContain('$4.00')
  const cells = within(region)
    .getAllByRole('row')
    .map((line) => [...line.children].map((cell) => cell.textContent))
  expect(cells).toEqual([
    ['Day', 'Billed', 'Coding agents, at API prices'],
    ['2026-03-09', '$1.00', '≈ $3.00'],
    ['2026-03-10', '$2.00', '—'],
    ['2026-03-11', '$0.00', '≈ $0.50 at most'],
  ])
  expect(
    within(region)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['Billed to your API keys', 'Coding agents, at API prices'])
})

const amount = fc.option(fc.integer({ min: 0, max: 1e6 }).map((cents) => cents / 100))

test('property: an amount always says ≈, and what has none shows no digit', () => {
  fc.assert(
    fc.property(amount, fc.constantFrom(true as const, undefined), (usd, atMost) => {
      const text = apiPriceText({ usd, atMost }, money)
      if (usd === null) expect(text).toBe('no price')
      else expect(text).toBe(`≈ ${money(usd)}${atMost ? ' at most' : ''}`)
    }),
  )
  expect(apiPriceInWords({ usd: 2, atMost: true }, money)).toBe('≈ $2.00 at API prices, at most')
  expect(apiPriceInWords({ usd: null }, money)).toBe('no price')
  expect(apiPriceText({ usd: 0.001 }, money)).toBe('≈ <$0.01')
})

test('property: an agent’s amounts are those of its programs, and no price stays no price', () => {
  const line = fc.record({ agentId: fc.constantFrom('a', 'b'), usd: amount })
  fc.assert(
    fc.property(fc.array(line, { minLength: 1, maxLength: 6 }), (lines) => {
      const rows = lines.map((one) => ({ ...row, ...one }))
      const all = codingByAgent(reportFixture('7d', { codingAgents: { usd: null, rows } }))
      for (const [id, { usd }] of all) {
        const mine = lines.filter((one) => one.agentId === id && one.usd !== null)
        if (mine.length === 0) expect(usd).toBeNull()
        else
          expect(usd).toBeCloseTo(
            mine.reduce((sum, one) => sum + one.usd!, 0),
            6,
          )
      }
    }),
  )
})

test('property: a short number of tokens is the number, to its last digit shown', () => {
  fc.assert(
    fc.property(fc.nat(2_000_000_000), (count) => {
      const [, digits, unit] = /^([\d.]+)([KM]?)$/.exec(formatTokens(count))!
      const size = { '': 1, K: 1000, M: 1_000_000 }[unit as '' | 'K' | 'M']
      const step = digits!.includes('.') || Number(digits) < 10 ? 0.1 : 1
      expect(Math.abs(Number(digits) * size - count)).toBeLessThanOrEqual(
        unit === '' ? 0 : (Math.max(step, 0.1) / 2) * size + 1e-6 * size,
      )
      expect(Number(digits)).toBeLessThan(unit === 'M' ? Infinity : 1000)
    }),
  )
  expect([null, 999, 1000, 760_000, 999_600, 1_240_000].map(formatTokens)).toEqual([
    ...['—', '999', '1K', '760K', '1M', '1.2M'],
  ])
})

test('nothing missing says nothing', () => {
  expect(noPriceText(undefined)).toBeNull()
  expect(withoutTokensText(coding)).toBeNull()
})
