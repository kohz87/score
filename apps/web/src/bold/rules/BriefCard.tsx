import { BRIEF_UNTIL, type HomeLooking } from '@score/contract'
import { useId, useState } from 'react'
import { SettingRow, SettingSwitch } from '../SettingRow.tsx'
import { hereZone } from './looking-words.ts'
import { TimeField } from './TimeField.tsx'
import { useSaves } from './use-saves.ts'

/** The morning brief: whether, when, and whether Telegram gets it too. */
export function BriefCard({
  looking,
  again,
}: {
  looking: HomeLooking
  again: () => Promise<void>
}) {
  const ids = useId()
  const { agentId, telegramLinked } = looking
  const { shown, save, problem, notice } = useSaves(
    looking.brief,
    (brief) => ({ agentId, brief: { ...brief, timezone: hereZone() } }),
    again,
  )
  const [late, setLate] = useState(false)
  return (
    <section
      className="card setrows bold-looking"
      data-protected="flex"
      aria-labelledby={`${ids}-title`}
    >
      <label className="setrow">
        <span className="setrow-text">
          <h2 id={`${ids}-title`}>Morning brief</h2>
          <span className="small muted">
            Once a day on Home: what needs you, what is done, what went wrong and what is due today.
          </span>
        </span>
        <input
          type="checkbox"
          className="setswitch"
          checked={shown.on}
          onChange={({ target: { checked } }) => save({ ...shown, on: checked })}
        />
      </label>
      {shown.on && (
        <SettingRow
          name="When"
          hint={
            shown.timezone === hereZone()
              ? 'If the computer was asleep it comes later, until 12:00.'
              : `By the clock of ${shown.timezone}`
          }
        >
          <div className="bold-look-pick">
            <select
              className="field"
              aria-label="Days"
              value={shown.days}
              onChange={({ target: { value } }) =>
                save({ ...shown, days: value === 'weekdays' ? 'weekdays' : 'every' })
              }
            >
              <option value="every">Every day</option>
              <option value="weekdays">Weekdays</option>
            </select>
            <TimeField
              label="Time"
              value={shown.at}
              max="11:59"
              onChange={(at) => {
                setLate(at >= BRIEF_UNTIL)
                if (at < BRIEF_UNTIL) save({ ...shown, at })
              }}
            />
          </div>
        </SettingRow>
      )}
      {late && <p role="alert">Choose a time before 12:00. Not saved.</p>}
      {shown.on && telegramLinked && (
        <SettingSwitch
          name="Send the brief to Telegram too"
          hint="Suggestions are opened in Score, not pressed there."
          on={shown.telegram}
          onChange={(telegram) => save({ ...shown, telegram })}
        />
      )}
      {problem && <p role="alert">{problem}</p>}
      <p role="status" className="small muted">
        {notice}
      </p>
    </section>
  )
}
