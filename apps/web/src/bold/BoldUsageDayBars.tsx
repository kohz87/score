import { dayLabel, dayTitle } from './bold-usage-model.ts'

export type DayBar = {
  date: string
  /** null: that day has no known figure, so it gets no bar and never a 0. */
  value: number | null
  text: string
  /** Said after the figure in the tooltip; over the bar there is no room for it. */
  note?: string
}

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
  const values = days.map((day) => day.value ?? 0)
  const max = Math.max(0, ...values)
  return (
    <div className="usage-jobs-chart">
      <div className="usage-jobs-bars" role="img" aria-label={label}>
        {days.map((day, index) => {
          const value = values[index] ?? 0
          // One busiest day: on a tie, the most recent (2026-10-28, two equal days showed two).
          const busiest = max > 0 && index === values.lastIndexOf(max)
          const height = max > 0 ? Math.max((value / max) * 150, value ? 4 : 0) : 0
          return (
            <span
              key={`${day.date}-${index}`}
              className="usage-jobs-column"
              data-day={day.date}
              data-total={value}
              title={`${dayTitle(day.date)}: ${day.text}${day.note ?? ''}`}
            >
              {(busiest || (everyValue && value > 0)) && (
                <span className="usage-jobs-value">{day.text}</span>
              )}
              <span
                className={`usage-jobs-bar${busiest ? ' usage-jobs-bar--busiest' : ''}`}
                data-part="bar"
                style={{ height: `${height}px` }}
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
    </div>
  )
}
