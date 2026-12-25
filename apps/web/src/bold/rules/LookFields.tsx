import {
  LOOK_EVERY_HOURS,
  type HomeLookingChoices,
  type LookingSettings,
  type LookSource,
} from '@score/contract'
import { SettingRow } from '../SettingRow.tsx'
import { dollars, EVERY, hereZone, limitsWith, modelKey } from './looking-words.ts'
import { TimeField } from './TimeField.tsx'

/** What looking around reads, when, for how much and with which model. */
export function LookFields({
  look,
  choices,
  usedToday,
  onChange,
}: {
  look: LookingSettings
  choices: HomeLookingChoices
  /** Null: it isn't on yet. */
  usedToday: number | null
  onChange: (look: LookingSettings) => void
}) {
  const { sources, everyHours, from, to, timezone, usdPerDay, model } = look
  const known = model !== null && choices.models.some((one) => modelKey(one) === modelKey(model))
  const toggle = (id: LookSource) =>
    onChange({
      ...look,
      sources: sources.includes(id) ? sources.filter((one) => one !== id) : [...sources, id],
    })
  const group = (label: string, own: boolean) => {
    const those = choices.models.filter((one) => one.own === own)
    return (
      those.length > 0 && (
        <optgroup label={label}>
          {those.map((one) => (
            <option key={modelKey(one)} value={modelKey(one)}>
              {own ? one.model : `${one.model} (${one.connection})`}
            </option>
          ))}
        </optgroup>
      )
    )
  }
  return (
    <>
      <SettingRow
        name="What it looks at"
        hint="A connector is here once its reading tools may run without asking."
      >
        <div className="bold-look-pick" role="group" aria-label="What it looks at">
          {choices.sources.map(({ id, label }) => {
            const on = sources.includes(id)
            return (
              <button
                key={id}
                type="button"
                className={`chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => toggle(id)}
              >
                {on && <span aria-hidden="true">✓ </span>}
                {label}
              </button>
            )
          })}
        </div>
      </SettingRow>
      <SettingRow
        name="How often"
        hint={timezone === hereZone() ? undefined : `By the clock of ${timezone}`}
      >
        <div className="bold-look-pick">
          <select
            className="field"
            aria-label="How often"
            value={everyHours}
            onChange={({ target: { value } }) =>
              onChange({ ...look, everyHours: LOOK_EVERY_HOURS.find((one) => one === +value)! })
            }
          >
            {LOOK_EVERY_HOURS.map((one) => (
              <option key={one} value={one}>
                {EVERY[one].replace(/^e/, 'E')}
              </option>
            ))}
          </select>
          <span className="bold-look-hours">
            <span className="small muted">between</span>
            <TimeField
              label="From"
              value={from}
              onChange={(next) => onChange({ ...look, from: next })}
            />
            <span className="small muted">and</span>
            <TimeField
              label="Until"
              value={to}
              onChange={(next) => onChange({ ...look, to: next })}
            />
          </span>
        </div>
      </SettingRow>
      <SettingRow
        name="At most a day"
        hint={`${usedToday === null ? '' : `${dollars(usedToday)} used today. `}At the limit it stops until tomorrow.`}
      >
        <select
          className="field"
          aria-label="At most a day"
          value={usdPerDay}
          onChange={({ target: { value } }) => onChange({ ...look, usdPerDay: Number(value) })}
        >
          {limitsWith(usdPerDay).map((usd) => (
            <option key={usd} value={usd}>
              {dollars(usd)}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow name="Model" hint="A cheap one is enough for looking">
        <select
          className="field bold-look-model"
          aria-label="Model"
          value={model ? modelKey(model) : ''}
          onChange={({ target: { value } }) => {
            const next = choices.models.find((one) => modelKey(one) === value)
            if (next)
              onChange({ ...look, model: { providerId: next.providerId, model: next.model } })
          }}
        >
          {!known && (
            <option value={model ? modelKey(model) : ''} disabled>
              {model ? `${model.model} (no known price)` : 'Choose a model'}
            </option>
          )}
          {group('Its own connection', true)}
          {group('Other connections', false)}
        </select>
      </SettingRow>
    </>
  )
}
