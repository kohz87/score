import { useId, type FormEvent, type ReactNode } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { settingProblem } from '../setting-problem.ts'
import { Frame } from '../shared-browser/SharedBrowserDialog.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { CommandsWindow } from './CommandsWindow.tsx'
import { FolderRulesWindow } from './FolderRulesWindow.tsx'
import { GONE, rulesAllow, triedWords } from './long-work-model.ts'
import { turnBackground, turnLong } from './long-work-queries.ts'
import { ReadWindow, type LongWindowProps } from './ReadWindow.tsx'

export type LongWindow = 'long' | 'background' | 'rules' | 'commands' | 'problem'

/** Switching something on: what it means, and the security password. */
function SwitchOn({
  title,
  ready,
  work,
  onClose,
  children,
}: {
  title: string
  ready: boolean
  work: (password: string) => Promise<unknown>
  onClose: () => void
  children: ReactNode
}) {
  const id = useId()
  const form = useSecretForm(GONE)
  const may = ready && !form.busy && form.password !== ''
  function submit(event: FormEvent) {
    event.preventDefault()
    if (may) void form.send(() => work(form.password), onClose)
  }
  return (
    <Frame labelledBy={id} onClose={onClose}>
      <form className="bold-lw-window" autoComplete="off" onSubmit={submit}>
        <h2 id={id}>{title}</h2>
        {children}
        <PasswordField {...form.field} />
        <SettingRefusal problem={form.problem} />
        <div className="bold-lw-acts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!may}>
            {form.busy ? 'Switching on…' : 'Switch on'}
          </button>
        </div>
      </form>
    </Frame>
  )
}

export function LongWorkWindow(props: LongWindowProps & { window: LongWindow }) {
  const { window, agentId, name, now, rules, acts, onClose } = props
  if (window === 'commands') return <CommandsWindow {...props} />
  if (window === 'rules') return <FolderRulesWindow {...props} />
  if (window === 'problem')
    return (
      <ReadWindow title="That didn’t work" onClose={onClose}>
        <p role="alert">{settingProblem(acts.off.error, GONE).text}</p>
      </ReadWindow>
    )
  if (window === 'background')
    return (
      <SwitchOn
        title={`Let ${name} run commands in the background?`}
        ready
        work={async (password) => acts.keep(await turnBackground(agentId, { on: true, password }))}
        onClose={onClose}
      >
        <p>Up to {now.mostAtOnce} at once. They go on while it does other things.</p>
      </SwitchOn>
    )
  if (now.missing.length > 0)
    return (
      <ReadWindow title={`${name} can’t do long work yet`} onClose={onClose}>
        {now.missing.map((sentence) => (
          <p key={sentence}>{sentence}</p>
        ))}
      </ReadWindow>
    )
  return (
    <SwitchOn
      title={`Let ${name} work without a time limit?`}
      ready={rulesAllow(rules) || rules === 'gone'}
      work={async (password) => {
        const { state, triedAt } = now.rules
        try {
          acts.keep(await turnLong(agentId, { on: true, password, rules: { state, triedAt } }))
        } catch (error) {
          // Perhaps the rules are others by now: then the new ones stand here before the next press.
          void acts.again()
          throw error
        }
      }}
      onClose={onClose}
    >
      <p className="bold-lw-warn">
        This agent can reach what you can reach on this computer. Keep it off a computer with live
        client data, or give it its own user.
      </p>
      <p>Work status then also shows the sub-agents it starts, and what each does.</p>
      {now.background && (
        <p>It may also run commands in the background, up to {now.mostAtOnce} at once.</p>
      )}
      <div className="bold-lw-line">
        <b>Folder rules</b>
        <span role="status" data-warn={(rules !== 'trying' && !rulesAllow(rules)) || undefined}>
          {rules === 'trying' ? 'Trying them…' : triedWords(now.rules)}
        </span>
        {rules !== 'trying' && !rulesAllow(rules) && (
          <button type="button" className="btn sm" onClick={() => acts.tryRules.mutate()}>
            {rules === 'new' ? 'Try them' : 'Try again'}
          </button>
        )}
      </div>
      {rules === 'gone' && (
        <p className="bold-lw-warn">
          If you switch this on, it works here without checks. If you didn’t remove them, bring them
          back first.
        </p>
      )}
      {acts.tryRules.isError && (
        <p role="alert">{settingProblem(acts.tryRules.error, GONE).text}</p>
      )}
    </SwitchOn>
  )
}
