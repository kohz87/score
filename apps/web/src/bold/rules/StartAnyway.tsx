import type { AgentSummary, HomeRulesResponse } from '@score/contract'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { agentDisplayName } from '../bold-agents.ts'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { putStartAnyway } from './rules-queries.ts'

type Choices = NonNullable<HomeRulesResponse['main']>['startAnyway']

/**
 * After mail or the web the main agent asks before it gives work out; for the agents ticked here it doesn't (RT.U5-6, decision
 * 230). Turning one on takes the password, turning it off nothing.
 */
export function StartAnyway({
  giver,
  name,
  choices,
  agents,
  onChanged,
}: {
  giver: string
  name: string
  choices: Choices
  agents: readonly AgentSummary[]
  onChanged: () => Promise<void>
}) {
  const form = useSecretForm('This agent is gone. It was removed somewhere else.')
  const [asking, setAsking] = useState<string | null>(null)
  const section = useRef<HTMLDivElement>(null)
  const nameOf = (id: string) => {
    const agent = agents.find((one) => one.id === id)
    return agent ? agentDisplayName(agent) : id
  }
  useEffect(() => {
    if (asking && !form.busy)
      section.current?.querySelector<HTMLInputElement>('form input')?.focus()
  }, [asking, form.busy])
  const put = (agentId: string, on: boolean, password?: string) =>
    void form.send(
      async () => {
        try {
          await putStartAnyway({ giver, agentId, on, ...(password ? { password } : {}) })
        } finally {
          await onChanged()
        }
      },
      () => setAsking(null),
    )
  function submit(event: FormEvent) {
    event.preventDefault()
    if (asking && form.password && !form.busy) put(asking, true, form.password)
  }
  if (choices.length === 0) return null
  return (
    <div
      className="bold-main-rule bold-start-anyway"
      role="group"
      aria-labelledby="start-anyway"
      ref={section}
    >
      <b id="start-anyway">After reading mail or the web</b>
      <p className="small muted">
        {name} asks you before it gives work out. For the agents you tick, the work starts anyway.
      </p>
      <ul>
        {choices.map(({ agentId, on, problem }) => (
          <li key={agentId}>
            <label>
              <input
                type="checkbox"
                checked={on}
                disabled={form.busy || (problem !== null && !on)}
                onChange={() => {
                  form.setProblem(null)
                  form.forget()
                  if (on) put(agentId, false)
                  else setAsking(agentId)
                }}
              />
              <span>
                {nameOf(agentId)}
                {problem && <span className="small muted"> · Can’t be ticked: {problem}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {asking && (
        <form
          className="bold-main-rule-secret"
          aria-label={`Start work for ${nameOf(asking)} anyway`}
          autoComplete="off"
          onSubmit={submit}
        >
          <p>
            An order hidden in a mail or a page could then make {nameOf(asking)} do something you
            never asked for. This ends by itself when {nameOf(asking)} is allowed to do more.
          </p>
          <PasswordField {...form.field} />
          <div className="row wrap">
            <button
              type="submit"
              className="btn primary"
              disabled={form.busy || form.password === ''}
            >
              {form.busy ? 'Saving…' : 'Start it anyway'}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={form.busy}
              onClick={() => {
                form.setProblem(null)
                setAsking(null)
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <SettingRefusal problem={form.problem} />
    </div>
  )
}
