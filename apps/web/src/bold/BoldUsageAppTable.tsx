import type { Reports } from '@score/contract'
import { useId } from 'react'
import { appSpendText } from './bold-usage-model.ts'

/** RT.U3-8: what apps asked models. It belongs to no agent, but it is part of what was billed. */
export function ByAppTable({
  apps,
  money,
}: {
  apps: NonNullable<Reports['byApp']>
  money: (usd: number | null) => string
}) {
  const title = useId()
  return (
    <section className="card usage-figure" aria-labelledby={title}>
      <header className="row wrap usage-figure-head">
        <h3 id={title}>By app</h3>
      </header>
      <table className="usage-table" aria-label="By app">
        <thead>
          <tr>
            <th scope="col">App</th>
            <th scope="col">Questions</th>
            <th scope="col">Tokens</th>
            <th scope="col">Billed</th>
          </tr>
        </thead>
        <tbody>
          {apps.map((app) => (
            <tr key={app.appId}>
              <th scope="row" dir="auto">
                {app.name.replace(/^App: /, '')}
              </th>
              <td>{app.questions}</td>
              <td>{app.tokens.toLocaleString('en')}</td>
              <td>{appSpendText(app, money)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted usage-note">
        What your apps asked a model themselves. It is part of what was billed, not of an agent’s
        runs.
      </p>
    </section>
  )
}
