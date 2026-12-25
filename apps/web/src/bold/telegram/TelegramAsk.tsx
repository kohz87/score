import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'

/** One decision about the bot or a linked phone, with the security password where it is needed. A protected surface. */
export function TelegramAsk({
  label,
  children,
  password = true,
  yes,
  no = 'Cancel',
  blocked = false,
  send,
  onDone,
  onNo,
}: {
  label: string
  children: ReactNode
  password?: boolean
  yes: string
  no?: string
  /** What is typed above can't be sent yet. */
  blocked?: boolean
  send: (password: string) => Promise<unknown>
  onDone?: () => void
  onNo: () => void
}) {
  const form = useSecretForm('This is gone. Reload the page.')
  const group = useRef<HTMLFormElement>(null)
  // Where the person pressed is gone or out of sight: the question is read next.
  useEffect(() => group.current?.focus(), [])
  const ready = !form.busy && !blocked && (!password || form.password !== '')
  function submit(event: FormEvent) {
    event.preventDefault()
    if (ready)
      void form.send(
        () => send(form.password),
        () => onDone?.(),
      )
  }
  return (
    <form
      ref={group}
      className="bold-telegram-ask"
      data-protected="flex"
      aria-label={label}
      autoComplete="off"
      tabIndex={-1}
      onSubmit={submit}
    >
      {children}
      {password && <PasswordField {...form.field} />}
      <SettingRefusal problem={form.problem} />
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={!ready}>
          {form.busy ? 'Working…' : yes}
        </button>
        <button type="button" className="btn ghost" disabled={form.busy} onClick={onNo}>
          {no}
        </button>
      </div>
    </form>
  )
}
