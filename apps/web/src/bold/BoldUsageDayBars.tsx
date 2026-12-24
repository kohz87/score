import { dayLabel, dayTitle } from './bold-usage-model.ts'

export type DayBar = {
  date: string
  /** null: that day has no known figure, so it gets no bar and never a 0. */
  value: number | null
  text: string
  /** Said after the figure in the tooltip; over the bar there is no room for it. */
  note?: string
  /** A second part on top, of another kind: drawn to the same scale, never added up in words. */
  coding?: { value: number; text: string }
}

/** The whole day in words. */
export const dayText = ({ value, text, note, coding }: DayBar): string =>
  coding
    ? `${value === null ? '' : `${text} billed${note ?? ''}, `}${coding.text} at API prices`
    : `${text}${note ?? ''}`

const heightOf = (value: number, max: number) =>
  max > 0 ? Math.max((value / max) * 140, value ? 4 : 0) : 0

/** One neutral bar per day, the busiest in ink. `everyValue` writes the figure over each bar, else over the busiest. */
export function DayBars({
  days,
  label,
  everyValue = false,
}: {
  days: DayBar[]
  label: string
  everyValue?: boolean
}) {
  const parts = days.some((day) => day.coding)
  const values = days.map((day) => (day.value ?? 0) + (day.coding?.value ?? 0))
  const max = Math.max(0, ...values)
  return (
    <div className={`usage-jobs-chart${parts ? ' usage-jobs-chart--parts' : ''}`}>
      <div className="usage-jobs-bars" role="img" aria-label={label}>
        {days.map((day, index) => {
          const value = values[index] ?? 0
          // One busiest day: on a tie, the most recent (2026-10-28, two equal days showed two).
          const busiest = max > 0 && index === values.lastIndexOf(max)
          return (
            <span
              key={`${day.date}-${index}`}
              className="usage-jobs-column"
              data-day={day.date}
              data-total={day.value ?? 0}
              title={`${dayTitle(day.date)}: ${dayText(day)}`}
            >
              {(busiest || (everyValue && value > 0)) && (
                <span className={`usage-jobs-value${busiest ? '' : ' usage-jobs-value--other'}`}>
                  {day.coding && <span>{day.coding.text}</span>}
                  {(!day.coding || !!day.value) && <span>{day.text}</span>}
                </span>
              )}
              {day.coding && (
                <span
                  className="usage-jobs-bar usage-jobs-bar--coding"
                  data-part="coding"
                  style={{ height: `${heightOf(day.coding.value, max)}px` }}
                />
              )}
              <span
                className={`usage-jobs-bar${busiest ? ' usage-jobs-bar--busiest' : ''}`}
                data-part="bar"
                style={{ height: `${heightOf(day.value ?? 0, max)}px` }}
              />
            </span>
          )
        })}
      </div>
      <div className="usage-jobs-labels" aria-hidden="true">
        {days.map((day, index) => (
          <span key={`${day.date}-${index}`} className="usage-jobs-label">
            {dayLabel(day.date, days.length, index)}
          </span>
        ))}
      </div>
      {parts && (
        <ul className="usage-day-legend">
          <li>Billed to your API keys</li>
          <li>Coding agents, at API prices</li>
        </ul>
      )}
    </div>
  )
}
