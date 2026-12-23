import type { Reports } from '@score/contract'
import { useId } from 'react'

type Row = NonNullable<Reports['byModel']>[number]
const nameOf = ({ model }: Row) => model ?? 'Model not known'

/** Spend by model (U1-32), beside the spend by agent: as far as Score knows which model it was. */
export function ModelSpendFigure({
  models,
  money,
}: {
  models: readonly Row[]
  money: (usd: number | null) => string
}) {
  const title = useId()
  const max = Math.max(0, ...models.map((row) => row.spendUsd))
  return (
    <section className="card usage-figure" aria-labelledby={title}>
      <header className="row wrap usage-figure-head">
        <h3 id={title}>Spend by model</h3>
      </header>
      <ul className="usage-spend" aria-labelledby={title}>
        {models.map((row) => (
          <li className="usage-spend-row" key={row.model ?? ''}>
            <span className="usage-spend-name usage-spend-model" title={nameOf(row)}>
              <span dir="auto">{nameOf(row)}</span>
            </span>
            <span className="usage-spend-bar-wrap">
              <span
                className="usage-spend-bar usage-spend-bar-model"
                style={{ width: `${max === 0 ? 0 : (row.spendUsd / max) * 80}%` }}
              />
              <span className="usage-spend-value">
                {money(row.spendUsd)}
                {row.estimated && ' estimated'}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {models.some((row) => row.model === null) && (
        <p className="small muted usage-note">
          Hermes agents and most coding agents don’t say which model their spend was for.
        </p>
      )}
    </section>
  )
}
