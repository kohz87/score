import {
  fitsFields,
  isPhone,
  listProgress,
  oneTimeYes,
  onlyChoice,
  type Approval,
  type ApprovalChoice,
  type ApprovalList as List,
  type ListedCall,
  type ServerAnswer,
  type ServerField,
} from '@score/contract'
import { useId, useState } from 'react'
import { CallWords, STATE } from './ListedCall.tsx'
import { PasswordField } from '../../bold/PasswordField.tsx'
import { useSecretForm } from '../../bold/use-secret-form.ts'
import { placeName, type ListPress } from './approval-list-model.ts'
import { jobGrant } from './score-approval-model.ts'
import './approval-list.css'

// RT.R3-31: one card for several calls of a connector's tool, and the questions of a connector's server. What the server says
// is drawn as letters only, in a box that says whose words they are; what it offers for always never stands first.

/** The server's own words for its "no"; the card's one Refuse stands for it. */
const isNo = (value: string) => /^(?:deny|decline|reject|refuse|cancel|no)(?:$|_)/i.test(value)

/**
 * What goes back as the server reads it: its own names for the fields and the choices. No person needs them to decide, so they
 * wait in a closed part, whole.
 */
function Sent({ server, fields }: { server: string; fields: readonly ServerField[] }) {
  return (
    <details className="score-list-sent" data-protected="block">
      <summary>What {server} is sent</summary>
      <ul>
        {fields.map((field) => (
          <li key={field.key}>
            {field.label}: <code dir="ltr">{field.key}</code>
            {field.kind === 'choice' && (
              <ul>
                {field.options.map(({ value, label }) => (
                  <li key={value}>
                    {label}: <code dir="ltr">{value}</code>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
        <li>
          Refuse: <code dir="ltr">decline</code>, without any of these
        </li>
      </ul>
    </details>
  )
}

const listed = (words: readonly string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** "Next time, my Allow in Score answers this same question": what it means, and the password it takes. */
function ForGood({
  open,
  on,
  onChange,
  disabled,
  field,
}: {
  open: readonly string[]
  on: boolean
  onChange: (on: boolean) => void
  disabled: boolean
  field: Parameters<typeof PasswordField>[0]
}) {
  return (
    <div className="score-list-good" data-protected="flex">
      <label className="score-list-tick">
        <input
          type="checkbox"
          data-protected="any"
          checked={on}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>Next time, my Allow in Score answers this same question</span>
      </label>
      {on && (
        <>
          <p className="score-approval-grant" data-protected="any">
            Only when it is word for word the same
            {open.length > 0 && `; just ${listed(open.map(placeName))} may be another`}. You can
            take this back in Connectors.
          </p>
          <PasswordField {...field} />
        </>
      )}
    </div>
  )
}

function Field({
  field,
  value,
  onChange,
}: {
  field: ServerField
  value: string
  onChange: (value: string) => void
}) {
  const id = useId()
  const label = (
    <label htmlFor={id}>{field.required ? field.label : `${field.label} (optional)`}</label>
  )
  const shared = { id, value, 'data-protected': 'any' }
  // Nothing is chosen for the person.
  const pick = (options: readonly { value: string; label: string }[]) => (
    <select {...shared} onChange={(event) => onChange(event.target.value)}>
      <option value="">Choose…</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
  return (
    <span className="score-list-field" data-protected="flex">
      {label}
      {field.kind === 'choice' ? (
        pick(field.options)
      ) : field.kind === 'yes_no' ? (
        pick([
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ])
      ) : (
        <input
          {...shared}
          type="text"
          autoComplete="off"
          inputMode={field.kind === 'number' ? 'decimal' : 'text'}
          {...(field.kind === 'text' ? { maxLength: field.max } : {})}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </span>
  )
}

/** What was put in, as the server wants it; a field that was left empty isn't there. */
function answerOf(fields: readonly ServerField[], given: Readonly<Record<string, string>>) {
  const answer: ServerAnswer = {}
  for (const { key, kind } of fields) {
    const value = given[key] ?? ''
    if (value === '') continue
    answer[key] = kind === 'yes_no' ? value === 'yes' : kind === 'number' ? Number(value) : value
  }
  return answer
}

/** The answers of a card with a list. Every "yes" names the calls that are ticked. */
export function ListAnswers({
  approval,
  list,
  ticked,
  sending,
  decide,
}: {
  approval: Approval
  list: List
  ticked: ReadonlySet<number>
  sending: boolean
  decide: (choice: ApprovalChoice, list?: ListPress) => unknown
}) {
  const [given, setGiven] = useState<Readonly<Record<string, string>>>({})
  const [forGood, setForGood] = useState(false)
  const secret = useSecretForm('')
  const grantId = useId()
  const nextId = useId()
  const chooseId = useId()
  const count = ticked.size
  const many = list.calls.length > 1
  // It would also cover the ones that were left out just now.
  const whole = list.calls.every(({ n, state }) => state !== 'waiting' || ticked.has(n))
  const yes = (choice: 'once' | 'session', more: ListPress = {}) => ({
    ...{ type: 'button' as const, 'data-protected': 'any', disabled: sending || count === 0 },
    onClick: () => void decide(choice, { ticked: [...ticked].sort((a, b) => a - b), ...more }),
  })
  const refuse = (
    <button
      key="refuse"
      type="button"
      className="btn ghost"
      data-protected="any"
      disabled={sending}
      onClick={() => void decide('deny')}
    >
      Refuse
    </button>
  )

  if (list.asks === 'server') {
    const choice = onlyChoice(list.fields)
    if (!choice) {
      const answer = answerOf(list.fields, given)
      const ready = fitsFields(list.fields, answer)
      return (
        <>
          <span className="score-list-form" data-protected="block">
            {list.fields.map((field) => (
              <Field
                key={field.key}
                field={field}
                value={given[field.key] ?? ''}
                onChange={(value) => setGiven({ ...given, [field.key]: value })}
              />
            ))}
          </span>
          <div className="score-approval-answers" data-protected="flex">
            <button
              className="btn"
              {...yes('once', { answer })}
              disabled={sending || count === 0 || !ready}
            >
              {many ? `Send for ${count}` : 'Send'}
            </button>
            {refuse}
          </div>
          <Sent server={list.server} fields={list.fields} />
        </>
      )
    }
    const options = choice.options.filter(({ value }) => !isNo(value))
    const onlyAlways = options.every(({ always }) => always)
    const once = oneTimeYes(list.fields)?.[choice.key]
    // What counts for good is decided at a computer, with the password.
    const offer = isPhone(navigator.userAgent) ? null : list.remember
    const good = offer !== null && forGood
    const kept = good ? { remember: true, password: secret.password } : {}
    const missing = good && secret.password === ''
    return (
      <>
        {offer && (
          <ForGood
            open={offer.open}
            on={forGood}
            onChange={setForGood}
            disabled={sending}
            field={secret.field}
          />
        )}
        <p className="score-list-choose" data-protected="any" id={chooseId}>
          {list.server}: <q dir="auto">{choice.label}</q>
        </p>
        <div
          className="score-approval-answers"
          data-protected="flex"
          role="group"
          aria-labelledby={chooseId}
        >
          {onlyAlways && refuse}
          {options.map(({ value, label, always }) => (
            <button
              key={value}
              className={always ? 'btn ghost' : 'btn'}
              {...yes('once', { answer: { [choice.key]: value }, ...kept })}
              // Only the yes for once can count again.
              disabled={sending || count === 0 || (good && (value !== once || missing))}
            >
              {many ? `${label} (${count})` : label}
            </button>
          ))}
          {!onlyAlways && refuse}
        </div>
        {options.some(({ always }) => always) && (
          <p className="score-approval-grant" data-protected="any">
            What {list.server} calls “always” is kept there, not in Score.
          </p>
        )}
        <Sent server={list.server} fields={list.fields} />
      </>
    )
  }

  const grant = whole ? jobGrant(approval) : null
  return (
    <>
      <div className="score-approval-answers" data-protected="flex">
        <button className="btn" {...yes('once')}>
          {`Allow ${count}`}
        </button>
        {list.next !== null && (
          <button className="btn ghost" aria-describedby={nextId} {...yes('once', { next: true })}>
            Allow this and the next ones like it in this answer
          </button>
        )}
        {grant && (
          <button className="btn ghost" aria-describedby={grantId} {...yes('session')}>
            Always for this job
          </button>
        )}
        {refuse}
      </div>
      {list.next !== null && (
        <p className="score-approval-grant" data-protected="any" id={nextId}>
          The next ones: up to {list.next} more that differ only in what they are about, until this
          answer ends or one goes wrong.
          {list.serverAsksToo && ` ${list.server} may still ask you itself.`}
        </p>
      )}
      {grant && (
        <p className="score-approval-grant" data-protected="any" id={grantId}>
          Always for this job covers {grant}.
        </p>
      )}
    </>
  )
}

/** How far an allowed list is, and why something wasn't done. */
export function ListResult({ approval }: { approval: Approval }) {
  const { list, title } = approval
  if (!list) return null
  const missed = list.calls.filter(({ state }) => ['refused', 'failed', 'unknown'].includes(state))
  const said = (call: ListedCall) =>
    call.state === 'refused' && call.note ? `${list.server} says “${call.note}”` : call.note
  return (
    <div className="score-list-result" role="group" aria-label={title} data-request={approval.id}>
      <b>{title}</b>
      <span role="status">{listProgress(list) ?? 'Allowed. It starts now.'}</span>
      {missed.length > 0 && (
        <ul>
          {missed.map((call) => (
            <li key={call.n}>
              <CallWords call={call} />
              <span>{said(call) ?? STATE[call.state]}</span>
            </li>
          ))}
        </ul>
      )}
      {list.calls.length > 1 && (
        <details>
          <summary>Show all {list.calls.length}</summary>
          <ul>
            {list.calls.map((call) => (
              <li key={call.n}>
                <CallWords call={call} />
                <span>{STATE[call.state]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
