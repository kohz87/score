import type { Reports } from '@score/contract'
import { useId } from 'react'
import { apiPriceText, type Money } from './bold-usage-coding.ts'

type Row = NonNullable<Reports['byModel']>[number]
const nameOf = ({ model }: Row) => model ?? 'Model not known'

/** By model (U1-32), as far as Score knows which it was. What coding agents used of one has a row of its own, with ≈. */
export function ModelSpendFigure({ models, money }: { models: readonly Row[]; money: Money }) {
  const title = useId()
  const max = Math.max(0, ...models.map((row) => row.spendUsd))
  return (
    <section className="card usage-figure" aria-labelledby={title}>
      <header className="row wrap usage-figure-head">
        <h3 id={title}>By model</h3>
      </header>
      <ul className="usage-spend" aria-labelledby={title}>
        {models.map((row) => (
          <li className="usage-spend-row" key={`${row.atApiPrices ?? ''} ${row.model ?? ''}`}>
            <span className="usage-spend-name usage-spend-model" title={nameOf(row)}>
              <span dir="auto">{nameOf(row)}</span>
            </span>
            <span className="usage-spend-bar-wrap">
              <span
                className="usage-spend-bar usage-spend-bar-model"
                style={{ width: `${max === 0 ? 0 : (row.spendUsd / max) * 80}%` }}
              />
              <span className="usage-spend-value">
                {row.atApiPrices
                  ? apiPriceText({ usd: row.spendUsd, atMost: row.atMost }, money)
                  : `${money(row.spendUsd)}${row.estimated ? ' estimated' : ''}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {models.some((row) => row.model === null) && (
        <p className="small muted usage-note">
          Hermes agents don’t say which model their spend was for.
        </p>
      )}
    </section>
  )
}
