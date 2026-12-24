import type { Reports } from '@score/contract'

export const reportCsvColumns = [
  'Agent',
  'Finished',
  'Runs',
  'Median time (min)',
  'First-time pass (%)',
  'Spend (USD)',
  'Runs without a known cost',
  'Runs still open without a cost',
  'Program',
  'Tokens in',
  'Of which cached',
  'Tokens out',
  'At API prices (USD)',
  'At most',
] as const

const FORMULA_START = /^[=+\-@\t\r]/

/** One RFC 4180 field. Cells a spreadsheet would read as a formula get a leading single quote. */
export function csvCell(value: string | number | null): string {
  let text = value === null ? '' : String(value)
  if (FORMULA_START.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

type Cell = string | number | null
/** The last columns: what a coding agent used. An agent that ran two programs has a further row with these alone. */
const codingCells = (row: NonNullable<Reports['codingAgents']>['rows'][number]): Cell[] => [
  ...[row.runtime, row.tokensIn, row.tokensCached, row.tokensOut],
  ...[row.usd === null ? null : row.usd.toFixed(2), row.atMost ? 'yes' : null],
]
const agentCells = (row: Reports['byAgent'][number], name: string): Cell[] => [
  name,
  row.finished,
  row.runs,
  row.medianSec === null ? null : Math.round(row.medianSec / 6) / 10,
  row.firstPassRate === null ? 'n/a' : Math.round(row.firstPassRate * 100),
  row.spendUsd === null ? null : row.spendUsd.toFixed(2),
  row.spendUnknownRuns ?? (row.spendUsd === null && !row.spendOpenRuns ? null : 0),
  row.spendOpenRuns ?? 0,
]
const NO_CODING: Cell[] = Array.from({ length: 6 }, () => null)

/** The same rows as the By agent table on the Reports page. Unknown values are empty; n/a (reviews) is "n/a". */
export function reportsToCsv(report: Reports, names: Record<string, string>): string {
  const rows = report.byAgent.flatMap((row): Cell[][] => {
    const [first, ...more] = (report.codingAgents?.rows ?? []).filter(
      ({ agentId }) => agentId === row.agentId,
    )
    const name = names[row.agentId] ?? row.agentId
    return [
      [...agentCells(row, name), ...(first ? codingCells(first) : NO_CODING)],
      ...more.map((one) => [name, ...Array.from({ length: 7 }, () => null), ...codingCells(one)]),
    ]
  })

  for (const app of report.byApp ?? [])
    rows.push([
      ...[app.name, null, app.questions, null, null],
      app.spendUsd === null ? null : app.spendUsd.toFixed(2),
      app.spendUnknownQuestions ?? 0,
      app.spendOpenQuestions ?? 0,
      ...NO_CODING,
    ])
  // Kanban attempts without a known agent (5.17a-1): counted, never assigned to anybody.
  if (report.unattributed)
    rows.push([
      ...['Unknown agent', null, report.unattributed.runs, null, null, null, null, null],
      ...NO_CODING,
    ])
  return (
    [reportCsvColumns, ...rows]
      .map((row) => row.map((cell) => csvCell(cell)).join(','))
      .join('\r\n') + '\r\n'
  )
}
