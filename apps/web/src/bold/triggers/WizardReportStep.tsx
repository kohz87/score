import { useId } from 'react'
import type { Wizard } from './wizard-model.ts'

export function WizardReportStep({
  wizard,
  reports,
  onChange,
  onSave,
}: {
  wizard: Wizard
  /** False: whoever gets the calls can't report back. */
  reports: boolean
  onChange: (change: Partial<Wizard>) => void
  onSave: () => void
}) {
  const closeHintId = useId()
  const mode = reports ? wizard.reportMode : 'off'
  const who = wizard.to === 'agent' ? 'agent' : 'lead'
  const Who = wizard.to === 'agent' ? 'The agent' : 'The lead'

  return (
    <div className="bold-trigger-report">
      <span className="small muted">
        {reports
          ? `At the end, Score can ask the ${who} to call one of its tools with a fixed argument template. The app’s token stays with that tool.`
          : 'This agent can’t report back to the app. Its answers stay in Score.'}
      </span>
      <fieldset className="bold-trigger-modes">
        <legend>Report back</legend>
        {(
          [
            ['off', 'Don’t report back', 'Results stay in Score; the job still links to the item.'],
            [
              'fixed',
              'Post with a tool every time',
              `${Who} calls this tool when the job is done.`,
            ],
            [
              'lead_decides',
              `Let ${who} decide`,
              `${Who} picks the tool; you confirm the first report-back.`,
            ],
          ] as const
        )
          .filter(([value]) => reports || value === 'off')
          .map(([value, label, hint]) => (
            <label key={value} className="bold-trigger-mode">
              <input
                type="radio"
                name="trigger-report-mode"
                value={value}
                checked={mode === value}
                onChange={() => onChange({ reportMode: value, problem: '' })}
              />
              <span>
                <b>{label}</b>
                <span className="small muted">{hint}</span>
              </span>
            </label>
          ))}
      </fieldset>
      <label className="check small bold-trigger-close" data-protected="flex">
        <input
          type="checkbox"
          checked={wizard.closeWhenAnswered}
          aria-label={`Close the job when the ${who} has answered`}
          aria-describedby={closeHintId}
          onChange={(event) => onChange({ closeWhenAnswered: event.target.checked, problem: '' })}
        />
        <span className="bold-trigger-close-copy">
          <b>Close the job when the {who} has answered</b>
          <span id={closeHintId} className="small muted">
            The next call waiting for this {wizard.to} starts straight away. Use it for questions;
            leave it off for work you follow up in the job.
            {mode !== 'off' &&
              ' Jobs that report back stay open: close them in the job when you are done.'}
          </span>
        </span>
      </label>
      {mode !== 'off' && (
        <div className="bold-trigger-form">
          <label>
            <span>Tool name</span>
            <input
              className="field"
              required
              maxLength={200}
              placeholder="e.g. add_comment"
              value={wizard.tool}
              onChange={(event) => onChange({ tool: event.target.value, problem: '' })}
            />
          </label>
          <label>
            <span>Arguments template (JSON)</span>
            <textarea
              className="field mono"
              required
              rows={5}
              value={wizard.args}
              onChange={(event) => onChange({ args: event.target.value, problem: '' })}
            />
          </label>
          <span className="small muted">
            Use JSON paths as holes, e.g. <code>{'{"id": "{{source.ref}}"}'}</code>. Every hole must
            sit inside a quoted string.
          </span>
        </div>
      )}
      {wizard.problem && <p role="alert">{wizard.problem}</p>}
      <div className="row wrap bold-trigger-actions">
        <button
          type="button"
          className="btn ghost"
          onClick={() => onChange({ step: 3, problem: '' })}
        >
          Back
        </button>
        <button
          type="button"
          className="btn primary bold-trigger-push"
          disabled={
            wizard.busy ||
            !wizard.mapping.ref ||
            !wizard.template.trim() ||
            (mode !== 'off' && (!wizard.tool.trim() || !wizard.args.trim()))
          }
          onClick={onSave}
        >
          {wizard.busy ? 'Saving…' : wizard.mode === 'edit' ? 'Save changes' : 'Save trigger'}
        </button>
      </div>
    </div>
  )
}
