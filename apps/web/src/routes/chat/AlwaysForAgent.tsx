import type { Approval, ApprovalChoice } from '@score/contract'
import { useEffect, useRef, type FormEvent } from 'react'
import { PasswordField } from '../../bold/PasswordField.tsx'
import { HONEST, UNKNOWN } from '../../bold/long-work/long-work-model.ts'
import { useSecretForm } from '../../bold/use-secret-form.ts'
import type { ListPress } from './approval-list-model.ts'
import '../../bold/long-work/long-work.css'

/** "Always for this agent…" on a card (decision 245): exactly this command, in exactly this folder, with the password. */
export function AlwaysForAgent({
  given: { command, folder, known },
  sending,
  decide,
  onBack,
}: {
  given: NonNullable<Approval['forAgent']>
  sending: boolean
  decide: (choice: ApprovalChoice, list?: ListPress) => unknown
  onBack: () => void
}) {
  const { password, field, forget } = useSecretForm('')
  const form = useRef<HTMLFormElement>(null)
  // As it opens, and when an answer was refused: the password is typed (again) here.
  useEffect(() => {
    if (sending) return
    forget()
    form.current?.querySelector('input')?.focus()
  }, [sending, forget])
  const ready = !sending && password !== ''
  function submit(event: FormEvent) {
    event.preventDefault()
    if (ready) void decide('once', { forAgent: true, password })
  }
  return (
    <form
      ref={form}
      className="bold-lw-always"
      data-protected="flex"
      aria-label="Always for this agent"
      autoComplete="off"
      onSubmit={submit}
    >
      <b>Always for this agent</b>
      <code dir="ltr">{command}</code>
      <p>
        Exactly this, in <code dir="ltr">{folder}</code> and in Score’s own copies of it. {HONEST}
        {known ? '' : ` ${UNKNOWN}`}
      </p>
      <PasswordField field={field.field} onChange={field.onChange} />
      <div className="score-approval-answers" data-protected="flex">
        <button className="btn" data-protected="any" disabled={!ready}>
          Add and approve
        </button>
        <button
          type="button"
          className="btn ghost"
          data-protected="any"
          disabled={sending}
          onClick={onBack}
        >
          Back
        </button>
      </div>
    </form>
  )
}
