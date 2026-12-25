import type { AgentSummary, ApiPriceView, Reports, Runtime } from '@score/contract'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { runtimeLabel } from '../components/runtime-label.ts'
import { formatDuration, formatPercent } from '../routes/reports/reports-format.ts'
import { apiPriceInWords, codingByAgent, type Money } from './bold-usage-coding.ts'
import { agentFor, onlyCoding, spendText } from './bold-usage-model.ts'

/** The row of a Hermes agent, or of one without runs in the range, may name no engine: then none is blamed. */
const noCache = (runtime: Runtime | undefined) =>
  runtime
    ? `${runtimeLabel(runtime) ?? 'Hermes'} gave no cache figures`
    : 'No cache figures in this range'
const noFigure = (why: string) => <span aria-label={why}>—</span>

/** What was billed and what its program used are said beside each other, never as one amount. */
function costText(
  row: Reports['byAgent'][number],
  coding: ApiPriceView | undefined,
  money: Money,
): string {
  if (!coding || (coding.usd === null && !onlyCoding(row))) return spendText(row, money)
  const used = apiPriceInWords(coding, money)
  return onlyCoding(row) ? used : `${spendText(row, money)} · ${used}`
}

export function ByAgentTable({
  report,
  agents,
  money,
}: {
  report: Reports | undefined
  agents: AgentSummary[]
  money: Money
}) {
  const coding = report ? codingByAgent(report) : new Map()
  return (
    <section className="card usage-figure usage-by-agent" aria-labelledby="usage-by-agent-title">
      <h3 id="usage-by-agent-title">Work by agent</h3>
      {!report ? (
        <p role="status" className="usage-loading">
          Loading the table…
        </p>
      ) : report.byAgent.length === 0 && !report.unattributed ? (
        <p className="usage-empty">No agents yet.</p>
      ) : (
        <table className="usage-table usage-rows" aria-labelledby="usage-by-agent-title">
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Jobs done</th>
              <th scope="col">Runs</th>
              <th scope="col">Median time</th>
              <th scope="col">First-time pass</th>
              <th scope="col">Cache hits</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {report.byAgent.map((row) => {
              const agent = agentFor(agents, row.agentId)
              return (
                <tr key={row.agentId}>
                  <th scope="row">
                    <span className="usage-agent-cell">
                      <AgentGlyph agent={agent} size="xs" bare decorative />
                      {agent.name}
                    </span>
                  </th>
                  <td data-l="Jobs done">{row.finished}</td>
                  <td data-l="Runs">{row.runs}</td>
                  <td data-l="Median time">{formatDuration(row.medianSec)}</td>
                  <td data-l="First-time pass">
                    {row.firstPassRate !== null
                      ? formatPercent(row.firstPassRate)
                      : /review/i.test(agent.role)
                        ? 'n/a, reviews'
                        : noFigure('No reviewed tasks in this range')}
                  </td>
                  <td data-l="Cache hits">
                    {row.cacheHitRate === null
                      ? noFigure(noCache(row.runtime))
                      : formatPercent(row.cacheHitRate)}
                  </td>
                  <td data-l="Cost">{costText(row, coding.get(row.agentId), money)}</td>
                </tr>
              )
            })}
            {report.unattributed && (
              <tr>
                <th scope="row">Unknown agent</th>
                <td data-l="Jobs done">—</td>
                <td data-l="Runs">{report.unattributed.runs}</td>
                <td data-l="Median time">—</td>
                <td data-l="First-time pass">—</td>
                <td data-l="Cache hits">—</td>
                <td data-l="Cost">—</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </section>
  )
}
