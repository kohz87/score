import type { AgentSummary, CodingAgentsReport } from '@score/contract'
import { Link } from 'react-router'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { runtimeLabel } from '../components/runtime-label.ts'
import {
  apiPriceText,
  formatTokens,
  noPriceText,
  withoutTokensText,
  type Money,
} from './bold-usage-coding.ts'
import { agentFor, chartTone } from './bold-usage-model.ts'

/** RT.U1-36: what coding agents used, in tokens and at API prices. The person pays a plan, so nothing here is "spent". */
export function CodingAgentsCard({
  coding,
  agents,
  money,
}: {
  coding: CodingAgentsReport
  agents: AgentSummary[]
  money: Money
}) {
  const max = Math.max(0, ...coding.rows.map((row) => row.usd ?? 0))
  const noPrice = noPriceText(coding.noPrice)
  const withoutTokens = withoutTokensText(coding)
  return (
    <section className="card usage-figure usage-coding" aria-labelledby="usage-coding-title">
      <header className="row wrap usage-figure-head">
        <h3 id="usage-coding-title" className="grow">
          Coding agents
        </h3>
        <b className="usage-coding-total">{apiPriceText(coding, money)}</b>
      </header>
      <table className="usage-table usage-rows" aria-labelledby="usage-coding-title">
        <thead>
          <tr>
            <th scope="col">Agent</th>
            <th scope="col">Program</th>
            <th scope="col">Runs</th>
            <th scope="col">Tokens in</th>
            <th scope="col">of which cached</th>
            <th scope="col">Tokens out</th>
            <td className="usage-coding-bar" />
            <th scope="col">At API prices</th>
          </tr>
        </thead>
        <tbody>
          {coding.rows.map((row) => {
            const agent = agentFor(agents, row.agentId)
            return (
              <tr key={`${row.agentId} ${row.runtime}`}>
                <th scope="row">
                  <span className="usage-agent-cell">
                    <AgentGlyph agent={agent} size="xs" bare decorative />
                    <span dir="auto">{agent.name}</span>
                  </span>
                </th>
                <td data-l="Program">{runtimeLabel(row.runtime)}</td>
                <td data-l="Runs">{row.runs}</td>
                <td data-l="Tokens in" title={row.tokensIn.toLocaleString('en')}>
                  {formatTokens(row.tokensIn)}
                </td>
                <td data-l="of which cached" title={row.tokensCached?.toLocaleString('en')}>
                  {formatTokens(row.tokensCached)}
                </td>
                <td data-l="Tokens out" title={row.tokensOut.toLocaleString('en')}>
                  {formatTokens(row.tokensOut)}
                </td>
                <td className="usage-coding-bar" aria-hidden="true">
                  {!!row.usd && (
                    <span
                      style={{ width: `${(row.usd / max) * 100}%`, background: chartTone(agent) }}
                    />
                  )}
                </td>
                <td data-l="At API prices">{apiPriceText(row, money)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="small muted usage-note">
        Their tokens times the API price of the model. You pay your plan, not this amount. Web
        searches through Codex count here too.
      </p>
      {coding.atMost && (
        <p className="small muted usage-note">
          At most: for some runs nobody knows what was cached, so all of it counts at the full
          price.
        </p>
      )}
      {withoutTokens && <p className="small muted usage-note">{withoutTokens}</p>}
      {noPrice && (
        <p className="small muted usage-note">
          {noPrice}{' '}
          <Link className="link" to="/b/settings/connections">
            See Prices in Settings › Connections
          </Link>
        </p>
      )}
    </section>
  )
}
