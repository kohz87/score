import type { AppDetail, AppPatch, ModelChoice } from '@score/contract'
import { useId, useState, type FormEvent } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { ModelPicker } from '../agent-page/ModelPicker.tsx'
import '../agent-page/score-agent.css'
import { useModelProviders } from '../providers/provider-queries.ts'
import '../repeating/bold-repeating-list.css'
import { moneyText, readMoney, readTokens, tokensText, todaysUse } from './app-limits.ts'
import { sameJson, useAppChange } from './apps-queries.ts'

const NONE: ModelChoice = { providerId: '', model: '' }

/** Whether an app may ask a model, which one, and how much: it spends the person's money, so no look may hide it. */
export function AsksCard({ app }: { app: AppDetail }) {
  const id = useId()
  const turning = useAppChange(app.id)
  const saving = useAppChange(app.id)
  const providers = useModelProviders()
  /** What the person has typed; what they haven't touched is the app's own. */
  const [typed, setTyped] = useState<{ tokens?: string; money?: string; model?: ModelChoice }>({})
  const [wrong, setWrong] = useState<{ tokens?: string; money?: string; model?: string }>({})
  const [saved, setSaved] = useState(false)
  const model = typed.model ?? app.model ?? NONE
  const type = (part: typeof typed) => {
    setTyped((now) => ({ ...now, ...part }))
    setSaved(false)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    const tokens = readTokens(typed.tokens ?? tokensText(app.limits))
    const money = readMoney(typed.money ?? moneyText(app.limits))
    const half = (model.providerId === '') !== (model.model.trim() === '')
    const found = {
      ...('problem' in tokens && { tokens: tokens.problem }),
      ...('problem' in money && { money: money.problem }),
      ...(half && { model: 'Choose an endpoint and one of its models.' }),
    }
    setWrong(found)
    setSaved(false)
    if (half || 'problem' in tokens || 'problem' in money) return
    const limits = { tokensPerDay: tokens.value, moneyPerDay: money.value }
    const chosen = model.providerId === '' ? null : { ...model, model: model.model.trim() }
    const patch: AppPatch = {
      ...(!sameJson(limits, app.limits) && { limits }),
      ...(!sameJson(chosen, app.model) && { model: chosen }),
    }
    if (Object.keys(patch).length > 0 && !(await saving.save(patch))) return
    setTyped({})
    setSaved(true)
  }

  const provider = providers.data?.find((one) => one.id === app.model?.providerId)
  const today = todaysUse(app)
  return (
    <section className="card app-asks" data-protected="flex" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Asking a model</h2>
      <div className="app-switch">
        <button
          type="button"
          role="switch"
          className="bold-rj-switch"
          aria-checked={app.asksModel}
          aria-label="Let the app ask a model"
          aria-describedby={`${id}-switch`}
          disabled={turning.busy}
          onClick={() => void turning.save({ asksModel: !app.asksModel })}
        >
          <span className="bold-rj-knob" aria-hidden="true" />
        </button>
        <span id={`${id}-switch`}>Let the app ask a model (no tools, no chat history)</span>
      </div>
      {turning.problem && <p role="alert">{turning.problem}</p>}
      <p className="app-quiet">
        {app.model
          ? `What the app writes goes to ${provider?.label ?? app.model.providerId}, model ${app.model.model}, and is paid like any other question.`
          : 'No model is chosen yet, so it can’t ask.'}
      </p>
      <p className="app-quiet app-today" data-level={today.level}>
        {today.words}
      </p>
      <form className="app-fields" onSubmit={(event) => void save(event)} noValidate>
        {providers.data ? (
          <div className="app-wide">
            <ModelPicker
              providers={providers.data}
              value={model}
              onChange={(choice) => type({ model: choice })}
            />
            {wrong.model && <p role="alert">{wrong.model}</p>}
          </div>
        ) : (
          providers.isError && (
            <LoadProblem
              className="app-wide"
              error={providers.error}
              what="your endpoints"
              onRetry={() => void providers.refetch()}
            />
          )
        )}
        <label htmlFor={`${id}-tokens`}>
          <span className="lab">Daily token limit</span>
          <input
            id={`${id}-tokens`}
            className="field"
            inputMode="numeric"
            autoComplete="off"
            value={typed.tokens ?? tokensText(app.limits)}
            aria-invalid={wrong.tokens ? true : undefined}
            aria-describedby={wrong.tokens ? `${id}-tokens-wrong` : undefined}
            onChange={(event) => type({ tokens: event.target.value })}
          />
          {wrong.tokens && (
            <span id={`${id}-tokens-wrong`} role="alert">
              {wrong.tokens}
            </span>
          )}
        </label>
        <label htmlFor={`${id}-money`}>
          <span className="lab">Daily limit in US dollars</span>
          <input
            id={`${id}-money`}
            className="field"
            inputMode="decimal"
            autoComplete="off"
            placeholder="None"
            value={typed.money ?? moneyText(app.limits)}
            aria-invalid={wrong.money ? true : undefined}
            aria-describedby={wrong.money ? `${id}-money-wrong` : undefined}
            onChange={(event) => type({ money: event.target.value })}
          />
          {wrong.money && (
            <span id={`${id}-money-wrong`} role="alert">
              {wrong.money}
            </span>
          )}
        </label>
        {saving.problem && (
          <p className="app-wide" role="alert">
            {saving.problem}
          </p>
        )}
        <div className="app-acts">
          <button type="submit" className="btn" disabled={saving.busy}>
            {saving.busy ? 'Saving…' : 'Save limits and model'}
          </button>
          {saved && <span role="status">Saved.</span>}
        </div>
      </form>
    </section>
  )
}
