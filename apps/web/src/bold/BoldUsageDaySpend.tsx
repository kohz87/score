import type { Reports } from '@score/contract'
import { useId, useState } from 'react'
import { DayBars, dayText } from './BoldUsageDayBars.tsx'
import { dayTitle, spendDays } from './bold-usage-model.ts'

/** Spend by day (RT.U1-10), of every engine: the server has it for the last 30 days, and the note says what is left out. */
export function DaySpendFigure({
  report,
  money,
}: {
  report: Reports
  money: (usd: number | null) => string
}) {
  const [showTable, setShowTable] = useState(false)
  const uid = useId().replace(/:/g, '')
  const { days, partial } = spendDays(report, money)
  const known = days.some((day) => day.value !== null || day.coding)
  const coding = days.some((day) => day.coding)
  return (
    <section className="card usage-figure" aria-labelledby={`usage-days-title-${uid}`}>
      <header className="row wrap usage-figure-head">
        <h3 id={`usage-days-title-${uid}`}>Spend by day</h3>
        {known && (
          <button
            type="button"
            className="link"
            aria-expanded={showTable}
            aria-controls={`usage-days-table-${uid}`}
            onClick={() => setShowTable((shown) => !shown)}
          >
            {showTable ? 'Hide table' : 'Show as table'}
          </button>
        )}
      </header>
      {known ? (
        <DayBars
          days={days}
          everyValue={days.length <= 7}
          label={`Spend by day: ${days.map((day) => `${dayTitle(day.date)}: ${dayText(day)}`).join(', ')}.`}
        />
      ) : (
        <p className="usage-empty">No day in this range has a known spend.</p>
      )}
      {partial && <p className="usage-note">{partial}</p>}
      {known && (
        <table
          id={`usage-days-table-${uid}`}
          className={showTable ? 'usage-table' : 'usage-sr-only'}
          aria-label="Spend by day"
        >
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">{coding ? 'Billed' : 'Spend'}</th>
              {coding && <th scope="col">Coding agents, at API prices</th>}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date}>
                <th scope="row">{day.date}</th>
                <td>
                  {day.text}
                  {day.note}
                </td>
                {coding && <td>{day.coding?.text ?? '—'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
