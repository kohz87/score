// RT.R2-7 (row R2.5): wherever the Reports page shows a partial cost, it says in words what is missing.
import type { Reports } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../data/resync.ts'
import { createStreamClient } from '../data/stream.ts'
import { jsonResponse, reportAgents, reportFixture } from '../test/reports-fixtures.ts'
import { BoldUsage } from './BoldUsage.tsx'
import { ModelSpendFigure } from './BoldUsageModelSpend.tsx'

class SilentEventSource extends EventTarget {
  close() {}
}

let close = () => {}
afterEach(() => {
  cleanup()
  close()
  vi.unstubAllGlobals()
})

type Row = Reports['byAgent'][number]
/** The page's three places for a spend: the headline, the figure's values and the table's last cells. */
async function shown(
  builder: Partial<Row>,
  reviewer: Partial<Row>,
  totals: Partial<Reports['totals']>,
  byApp?: Reports['byApp'],
  unattributed?: Reports['unattributed'],
) {
  const base = reportFixture('7d')
  const report = reportFixture('7d', {
    ...(byApp && { byApp }),
    ...(unattributed && { unattributed }),
    totals: { ...base.totals, ...totals },
    byAgent: [
      { ...base.byAgent[0]!, ...builder },
      { ...base.byAgent[1]!, ...reviewer },
    ],
  })
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input), 'http://x')
      if (pathname === '/api/agents')
        return Promise.resolve(jsonResponse({ asOfSeq: 0, items: reportAgents }))
      if (pathname === '/api/reports') return Promise.resolve(jsonResponse(report))
      return Promise.resolve(jsonResponse({ error: { code: 'not_found', message: 'No' } }, 404))
    }),
  )
  const queryClient = createQueryClient()
  queryClient.setDefaultOptions({ queries: { retry: false } })
  const client = createStreamClient({ EventSourceImpl: SilentEventSource as never })
  const queries = createStreamQueryRegistry(queryClient, client, immediateFrameScheduler)
  close = () => {
    queries.dispose()
    client.close()
  }
  render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <MemoryRouter>
          <BoldUsage />
        </MemoryRouter>
      </StreamContext>
    </QueryClientProvider>,
  )
  const numbers = await screen.findByRole('region', { name: 'Usage in numbers' })
  const figure = screen.getByRole('region', { name: 'By agent' })
  const table = screen.getByRole('table', { name: 'Work by agent' })
  return {
    headline: numbers.querySelector('[data-stat="spend"]')!.textContent,
    figure: [...figure.querySelectorAll('.usage-spend-value')].map((value) => value.textContent),
    note: figure.querySelector('.usage-note')!.textContent,
    table: within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell').at(-1)!.textContent),
  }
}

test('a partial amount comes with the number of runs that are missing', async () => {
  const page = await shown(
    { spendUsd: 0.02, spendUnknownRuns: 9, spendBasis: 'estimated', runtime: 'codex' },
    {
      spendUsd: 0.01,
      spendUnknownRuns: 1,
      spendOpenRuns: 1,
      spendBasis: 'reported',
      runtime: 'score',
    },
    { spendUsd: 0.03, spendUnknownRuns: 10, spendOpenRuns: 1 },
  )
  expect(page.headline).toBe('Billed$0.0310 runs not known · 1 still running')
  const rows = ['$0.02 estimated · 9 runs not known', '$0.01 · 1 run not known · 1 still running']
  expect(page.figure).toEqual(rows)
  expect(page.table).toEqual(rows)
})

test('Hermes gives no number, so none is made up, and the known sum is never a dash', async () => {
  const page = await shown(
    { spendUsd: 0.02, spendUnknownRuns: 9, spendBasis: 'reported', runtime: 'codex' },
    { spendUsd: null, spendUnknownRuns: 1 },
    { spendUsd: 0.02, spendUnknownRuns: 10 },
  )
  expect(page.headline).toBe('Billed$0.02some runs not known')
  expect(page.table).toEqual(['$0.02 · 9 runs not known', 'some runs not known'])
})

test('an agent that is only still running is not said to have given no cost', async () => {
  const page = await shown(
    { spendUsd: null, spendOpenRuns: 1, spendBasis: 'unknown', runtime: 'codex' },
    {},
    { spendUsd: 9.3, spendOpenRuns: 1, spendExcluded: ['builder'] },
  )
  expect(page.headline).toBe('Billed$9.301 still running')
  expect(page.table).toEqual(['1 still running', '$9.30'])
  expect(page.note).not.toContain('left out')
})

test('a complete amount stands alone', async () => {
  const page = await shown({}, {}, {})
  expect(page.headline).toBe('Billed$41.20to your API keys')
  expect(page.table).toEqual(['$22.40', '$9.30'])
})

test('what apps asked has a table of its own, and what isn’t known of it stands beside the headline', async () => {
  const app = {
    appId: 'a',
    name: 'App: cost dashboard',
    questions: 4,
    tokens: 1240,
    spendUsd: 0.14,
  }
  const page = await shown({}, {}, { spendUsd: 41.34, spendUnknownRuns: 1, spendOpenRuns: 1 }, [
    { ...app, spendUnknownQuestions: 1, spendOpenQuestions: 1 },
    { ...app, appId: 'b', name: 'App: deleted', spendUsd: null, spendUnknownQuestions: 4 },
  ])
  expect(page.headline).toBe('Billed$41.345 questions of apps not known · 1 still being answered')
  const rows = within(screen.getByRole('table', { name: 'By app' })).getAllByRole('row')
  expect(rows.slice(1).map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
    [
      'cost dashboard',
      '4',
      '1,240',
      '$0.14 · 1 question of apps not known · 1 still being answered',
    ],
    ['deleted', '4', '1,240', '4 questions of apps not known'],
  ])
  cleanup()
  await shown({}, {}, {})
  expect(screen.queryByRole('table', { name: 'By app' })).toBeNull()
})

test('spend by model stands beside spend by agent, and says what belongs to no known model (U1-32)', () => {
  render(
    <ModelSpendFigure
      models={[
        { model: 'example-large', spendUsd: 2 },
        { model: 'example-small', spendUsd: 1, estimated: true },
        { model: null, spendUsd: 0.5 },
      ]}
      money={(usd) => `$${usd}`}
    />,
  )
  const rows = within(screen.getByRole('list', { name: 'By model' })).getAllByRole('listitem')
  expect(rows.map((row) => row.textContent)).toEqual([
    'example-large$2',
    'example-small$1 estimated',
    'Model not known$0.5',
  ])
  expect(screen.getByText(/don’t say which model/)).toBeDefined()
})

test.each([
  [1, 'Unknown agent: 1 run with no known agent, no confirmed working time.'],
  [2, 'Unknown agent: 2 runs with no known agent, no confirmed working time.'],
])(
  '%s run without a known agent is said in words that fit the number (U1-36)',
  async (runs, text) => {
    await shown({}, {}, {}, undefined, { runs, workingSec: 0 })
    expect(screen.getByText(/^Unknown agent:/).textContent).toBe(text)
  },
)
