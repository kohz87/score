import { useMemo } from 'react'
import { Choices, Field } from './RepeatingFields.tsx'
import { tomorrow } from './once.ts'
import type { FormKind, RepeatingForm } from './repeating-form.ts'
import { WEEKDAY_NAMES, previewNext, zoneLabel } from './schedule-words.ts'

const KINDS: { id: FormKind; label: string }[] = [
  { id: 'daily', label: 'Every day' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'weekly', label: 'Every week' },
  { id: 'monthly', label: 'Every month' },
  { id: 'custom', label: 'Custom' },
]
// Only Score's own jobs run once; a job of Hermes' keeps the choices it had.
const OWN_KINDS = [...KINDS.slice(0, 4), { id: 'once' as const, label: 'Once, on…' }, KINDS[4]!]

export function WhenField({
  form,
  now,
  own,
  zone: jobZone = null,
  onChange,
}: {
  form: RepeatingForm
  now: Date
  /** Score keeps the job. */
  own: boolean
  /** The zone the job's time is read in, when it isn't the person's own and the time wasn't changed. */
  zone?: string | null
  onChange: (patch: Partial<RepeatingForm>) => void
}) {
  const zone = useMemo(() => zoneLabel(now), [now])
  const next =
    form.kind === 'once' || jobZone ? null : previewNext(form.kind, form.time, form.day, now)
  const read = jobZone ? `${jobZone} time, until you change it` : `your time (${zone})`
  return (
    <Field label="When">
      <Choices
        label="When"
        value={form.kind}
        options={own ? OWN_KINDS : KINDS}
        onPick={(kind) =>
          onChange({
            kind,
            ...(kind === 'once' && !form.date ? { date: tomorrow(now) } : {}),
          })
        }
      />
      {form.kind === 'custom' ? (
        <span className="bold-rj-row">
          <input
            aria-label="Schedule"
            placeholder="0 8 * * 1-5, or every 2h"
            value={form.custom}
            onChange={(event) => onChange({ custom: event.target.value })}
          />
          <span className="bold-rj-hint">as typed · read in {read}</span>
        </span>
      ) : (
        <span className="bold-rj-row">
          {form.kind === 'weekly' && (
            <select
              aria-label="Day of the week"
              value={form.day}
              onChange={(event) => onChange({ day: Number(event.target.value) })}
            >
              {WEEKDAY_NAMES.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {form.kind === 'monthly' && (
            <select
              aria-label="Day of the month"
              value={form.day}
              onChange={(event) => onChange({ day: Number(event.target.value) })}
            >
              {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                <option key={day} value={day}>
                  Day {day}
                </option>
              ))}
            </select>
          )}
          {form.kind === 'once' && (
            <input
              aria-label="Date"
              type="date"
              value={form.date}
              onChange={(event) => onChange({ date: event.target.value })}
            />
          )}
          <input
            aria-label="Time"
            type="time"
            value={form.time}
            onChange={(event) => onChange({ time: event.target.value })}
          />
          <span className="bold-rj-hint">
            {read}
            {next ? ` · next: ${next}` : ''}
          </span>
        </span>
      )}
    </Field>
  )
}
