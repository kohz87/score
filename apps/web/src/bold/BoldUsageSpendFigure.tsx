import type { AgentSummary, Reports } from '@score/contract'
import { useId, useState } from 'react'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { onTeam } from './bold-agents.ts'
import { apiPriceText, codingByAgent, type Money } from './bold-usage-coding.ts'
import { agentFor, chartTone, onlyCoding, spendText } from './bold-usage-model.ts'

/** By agent: what was billed, and what its program used at API prices in a row of its own, with ≈. */
export function SpendFigure({
  report,
  agents,
  money,
}: {
  report: Reports
  agents: AgentSummary[]
  money: Money
}) {
  const [showTable, setShowTable] = useState(false)
  const uid = useId().replace(/:/g, '')
  const tableId = `usage-spend-table-${uid}`
  const coding = codingByAgent(report)
  // Left out for good: an agent that is only still running may yet get its amount.
  const leftOut = report.byAgent.filter(
    (row) =>
      report.totals.spendExcluded?.includes(row.agentId) &&
      (row.spendUnknownRuns || !row.spendOpenRuns),
  ).length
  const rows = report.byAgent
    // 3.7.13 (owner): a removed agent with nothing spent in the period is noise; one that spent stays, so totals add up.
    .filter((row) => {
      // Until the agents load nothing is hidden, so a row doesn't flicker in.
      if (row.spendUsd !== null || coding.has(row.agentId) || agents.length === 0) return true
      const known = agents.find((agent) => agent.id === row.agentId)
      return known !== undefined && onTeam(known)
    })
    .flatMap((row) => {
      const agent = agentFor(agents, row.agentId)
      const used = coding.get(row.agentId)
      const billed = { key: row.agentId, agent, usd: row.spendUsd, text: spendText(row, money) }
      if (!used) return [billed]
      const gauge = { ...billed, key: `${row.agentId} coding`, usd: used.usd }
      const mine = { ...gauge, text: apiPriceText(used, money) }
      if (onlyCoding(row)) return [mine]
      // Without a price it says nothing beside what was billed: the card "Coding agents" has its tokens.
      return used.usd === null ? [billed] : [billed, mine]
    })
    .sort((a, b) => {
      if (a.usd === null) return b.usd === null ? 0 : 1
      if (b.usd === null) return -1
      return b.usd - a.usd || a.agent.name.localeCompare(b.agent.name)
    })
  const max = Math.max(0, ...rows.map((row) => row.usd ?? 0))

  return (
    <section className="card usage-figure" aria-labelledby={`usage-spend-title-${uid}`}>
      <header className="row wrap usage-figure-head">
        <h3 id={`usage-spend-title-${uid}`}>By agent</h3>
        {rows.length > 0 && (
          <button
            type="button"
            className="link"
            aria-expanded={showTable}
            aria-controls={tableId}
            onClick={() => setShowTable((shown) => !shown)}
          >
            {showTable ? 'Hide table' : 'Show as table'}
          </button>
        )}
      </header>
      {rows.length === 0 ? (
        <p className="usage-empty">No agents yet.</p>
      ) : (
        <div
          className="usage-spend"
          role="img"
          aria-label={`By agent: ${rows.map((row) => `${row.agent.name} ${row.text}`).join(', ')}.`}
        >
          {rows.map((row) => {
            const color = chartTone(row.agent)
            const width = row.usd === null || max === 0 ? 0 : (row.usd / max) * 80
            return (
              <div className="usage-spend-row" key={row.key}>
                <span className="usage-spend-name">
                  <AgentGlyph
                    agent={{ ...row.agent, style: { ...row.agent.style, color } }}
                    size="xs"
                    bare
                    decorative
                  />
                  {row.agent.name}
                </span>
                <span className="usage-spend-bar-wrap">
                  <span
                    className="usage-spend-bar"
                    title={`${row.agent.name}: ${row.text}`}
                    style={{ width: `${width}%`, background: color }}
                  />
                  <span className="usage-spend-value">{row.text}</span>
                </span>
              </div>
            )
          })}
        </div>
      )}
      <p className="small muted usage-note">
        Free models count as $0, where providers report it.
        {report.totals.spendEstimated
          ? ' An estimated amount is counted from tokens and list prices.'
          : ''}
        {leftOut
          ? ` ${leftOut === 1 ? 'One agent gave' : 'Some agents gave'} no cost and ${leftOut === 1 ? 'is' : 'are'} left out.`
          : ''}
      </p>
      <table
        id={tableId}
        className={showTable ? 'usage-table' : 'usage-sr-only'}
        aria-label="By agent"
      >
        <thead>
          <tr>
            <th scope="col">Agent</th>
            <th scope="col">Cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.agent.name}</th>
              <td>{row.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
