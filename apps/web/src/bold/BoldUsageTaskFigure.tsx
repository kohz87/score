import type { AgentSummary, Reports } from '@score/contract'
import { useId, useState } from 'react'
import { agentFor, dayTitle } from './bold-usage-model.ts'
import { DayBars } from './BoldUsageDayBars.tsx'

export function TaskFigure({ report, agents }: { report: Reports; agents: AgentSummary[] }) {
  const [showTable, setShowTable] = useState(false)
  const uid = useId().replace(/:/g, '')
  const tableId = `usage-tasks-table-${uid}`
  const count = (day: Reports['byDay'][number], id: string) => {
    const n = day.perAgent[id] ?? 0
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  const totals = report.byDay.map((day) =>
    Object.keys(day.perAgent).reduce((sum, id) => sum + count(day, id), 0),
  )
  const agentIds = new Set<string>()
  for (const day of report.byDay)
    for (const [id, n] of Object.entries(day.perAgent)) if (n > 0) agentIds.add(id)
  const known = agents.filter((agent) => agentIds.has(agent.id))
  const unknown = [...agentIds]
    .filter((id) => !agents.some((agent) => agent.id === id))
    .map((id) => agentFor(agents, id))
  const series = [...known, ...unknown]
  const summary = report.byDay
    .map((day, index) => `${dayTitle(day.date)}: ${totals[index]}`)
    .join(', ')

  return (
    <section className="card usage-figure" aria-labelledby={`usage-tasks-title-${uid}`}>
      <header className="row wrap usage-figure-head">
        <h3 id={`usage-tasks-title-${uid}`}>Jobs done per day</h3>
        {report.totals.tasksFinished > 0 && (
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
      {report.totals.tasksFinished === 0 ? (
        <p className="usage-empty">No jobs finished in this range.</p>
      ) : (
        <DayBars
          label={`Jobs done: ${summary}.`}
          days={report.byDay.map((day, index) => ({
            date: day.date,
            value: totals[index] ?? 0,
            text: String(totals[index] ?? 0),
          }))}
        />
      )}
      {report.totals.tasksFinished > 0 && (
        <table
          id={tableId}
          className={showTable ? 'usage-table' : 'usage-sr-only'}
          aria-label="Jobs done per day, by agent"
        >
          <caption>Jobs done per day, by agent</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Jobs done</th>
              {series.map((agent) => (
                <th key={agent.id} scope="col">
                  {agent.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.byDay.map((day, index) => (
              <tr key={`${day.date}-${index}`}>
                <th scope="row">{day.date}</th>
                <td>{totals[index]}</td>
                {series.map((agent) => (
                  <td key={agent.id}>{count(day, agent.id)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
