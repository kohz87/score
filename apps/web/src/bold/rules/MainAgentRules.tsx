import {
  ACTION_KINDS,
  ACTION_NAMES,
  needsPassword,
  type ActionKind,
  type ActionRule,
  type ActionRules,
} from '@score/contract'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { SettingRow } from '../SettingRow.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { putMainRule } from './rules-queries.ts'
import './main-agent-rules.css'

const CHOICES: readonly [ActionRule, string][] = [
  ['do', 'Do it'],
  ['ask', 'Ask me'],
  ['never', 'Never'],
]
const HINTS: Partial<Record<ActionKind, string>> = {
  give: 'After words from outside it still waits for you, except for the agents you tick below',
}

/** What the main agent may do by itself, kind by kind. A choice counts at once; what reaches others takes the password first. */
export function MainAgentRules({
  agentId,
  name,
  rules,
  onChanged,
  afterOutside,
}: {
  agentId: string
  name: string
  rules: ActionRules
  /** Reads the rules again. */
  onChanged: () => Promise<void>
  /** Whose work starts also after words from outside. */
  afterOutside?: ReactNode
}) {
  const form = useSecretForm('This agent is gone. It was removed somewhere else.')
  /** The kind whose password is asked for. */
  const [asking, setAsking] = useState<ActionKind | null>(null)
  /** The kind the last answer was about. */
  const [about, setAbout] = useState<ActionKind | null>(null)
  const [notice, setNotice] = useState('')
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (asking) section.current?.querySelector<HTMLInputElement>('form input')?.focus()
  }, [asking])
  /** The field goes away: whoever uses the keyboard goes on where they pressed. */
  const close = () => {
    if (!asking) return
    setAsking(null)
    section.current?.querySelector<HTMLElement>(`[data-kind="${asking}"] .seg button`)?.focus()
  }

  function put(kind: ActionKind, rule: ActionRule, password?: string) {
    setAbout(kind)
    void form.send(
      async () => {
        try {
          await putMainRule({ agentId, kind, rule, ...(password ? { password } : {}) })
        } finally {
          // Also after a refusal: another window may have changed what stands here.
          await onChanged()
        }
      },
      () => {
        close()
        setNotice(`Saved. ${ACTION_NAMES[kind]}: ${CHOICES.find(([id]) => id === rule)![1]}.`)
      },
    )
  }
  // A refused password: the button that was pressed is off now, so the field takes the keyboard again.
  useEffect(() => {
    if (asking && form.problem && !form.busy)
      section.current?.querySelector<HTMLInputElement>('form input')?.focus()
  }, [asking, form.problem, form.busy])
  function choose(kind: ActionKind, rule: ActionRule) {
    if (form.busy) return
    form.setProblem(null)
    setNotice('')
    setAsking(null)
    if (rule === rules[kind]) return
    if (needsPassword(kind, rule)) {
      form.forget()
      setAsking(kind)
      setAbout(kind)
    } else put(kind, rule)
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (asking && form.password && !form.busy) put(asking, 'do', form.password)
  }

  return (
    <section
      className="card setrows bold-main-rules"
      data-protected="flex"
      aria-labelledby="main-agent-rules"
      ref={section}
    >
      <h2 id="main-agent-rules">What {name} may do</h2>
      <p className="small muted bold-main-rules-lead">
        For your main agent only. Score still asks or refuses where it always did, and it asks when
        it can’t tell what an action does.
      </p>
      {ACTION_KINDS.map((kind) => (
        <div key={kind} className="bold-main-rule" data-kind={kind}>
          <SettingRow name={ACTION_NAMES[kind]} hint={HINTS[kind]}>
            <div className="seg" role="group" aria-label={ACTION_NAMES[kind]}>
              {CHOICES.map(([rule, label]) => (
                <button
                  key={rule}
                  type="button"
                  className={rules[kind] === rule ? 'on' : undefined}
                  aria-pressed={rules[kind] === rule}
                  aria-disabled={form.busy || undefined}
                  onClick={() => choose(kind, rule)}
                >
                  {label}
                </button>
              ))}
            </div>
          </SettingRow>
          {asking === kind && (
            <form
              className="bold-main-rule-secret"
              aria-label={`${ACTION_NAMES[kind]} without asking`}
              autoComplete="off"
              onSubmit={submit}
            >
              <p>{name} then does this without asking you.</p>
              <PasswordField {...form.field} />
              <div className="row wrap">
                <button
                  type="submit"
                  className="btn primary"
                  disabled={form.busy || form.password === ''}
                >
                  {form.busy ? 'Saving…' : 'Let it do this'}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={form.busy}
                  onClick={() => {
                    form.setProblem(null)
                    close()
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
          {about === kind && <SettingRefusal problem={form.problem} />}
        </div>
      ))}
      {afterOutside}
      <div className="bold-main-rule">
        <SettingRow name="Move money, change passwords">
          <span className="chip">Only you</span>
        </SettingRow>
      </div>
      <p role="status" className="small muted">
        {notice}
      </p>
    </section>
  )
}
