import { isPhone, type AgentDetail } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useMediaQuery } from '../../data/use-media.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { Chevron } from '../goal/goal-parts.tsx'
import { settingProblem } from '../setting-problem.ts'
import { RULES_WORD, phoneWords, rulesAllow, type RulesNow } from './long-work-model.ts'
import { longWorkQuery, useLongWorkActs } from './long-work-queries.ts'
import { LongWorkWindow, type LongWindow } from './LongWorkWindow.tsx'
import './long-work.css'

/** "Long work" of a coding agent (decision 245). It never changes its size: what needs room is a window over the page. */
export function LongWorkCard({ agent }: { agent: AgentDetail }) {
  const read = useQuery(longWorkQuery(agent.id))
  const acts = useLongWorkActs(agent.id)
  const [open, setOpen] = useState<LongWindow | null>(null)
  const small = useMediaQuery('(max-width: 860px)')
  const phone = small || isPhone(navigator.userAgent)
  const now = read.data
  const rules: RulesNow = acts.tryRules.isPending ? 'trying' : (now?.rules.state ?? 'new')
  const on = now?.on ?? false
  const paused = now?.paused ?? false

  const turn = (what: 'long' | 'background', isOn: boolean) => {
    acts.off.reset()
    if (!isOn) setOpen(what)
    else acts.off.mutate(what, { onError: () => setOpen('problem') })
  }
  const row = (window: 'rules' | 'commands', label: string, value: string, warn = false) => (
    <button
      type="button"
      className="bold-lw-row"
      disabled={!now}
      aria-haspopup="dialog"
      onClick={() => setOpen(now?.offered ? window : 'long')}
    >
      <span>{label}</span>
      <span className="bold-lw-value" data-warn={warn || undefined}>
        {value}
      </span>
      <Chevron />
    </button>
  )
  const words = now && phoneWords(now, rules)
  return (
    <section
      className="team-card bold-lw-card"
      data-protected="flex"
      id="agent-long-work"
      aria-labelledby="coding-long-work"
      data-off={!on || undefined}
    >
      <h2 id="coding-long-work">
        Long work
        {paused && !phone && <span className="bold-lw-paused">Paused</span>}
      </h2>
      {read.isError && !now ? (
        <p role="alert">{settingProblem(read.error, 'This agent is gone. It was removed.').text}</p>
      ) : phone ? (
        <>
          <p className="team-model-name" data-warn={paused || undefined}>
            {words?.value ?? 'Loading…'}
          </p>
          {words && <p className="team-muted-strong">{words.says}</p>}
          <p className="small muted">You can change this on a computer.</p>
          {on && (
            <button
              type="button"
              className="btn sm"
              aria-haspopup="dialog"
              onClick={() => setOpen(paused ? 'rules' : 'commands')}
            >
              {paused ? 'This folder’s rules' : 'Commands'}
            </button>
          )}
        </>
      ) : (
        <div className="bold-lw-rows">
          <label className="bold-lw-row">
            <span>No time limit</span>
            <input
              type="checkbox"
              role="switch"
              className="bold-lw-switch"
              checked={on}
              disabled={!now || acts.off.isPending}
              onChange={() => turn('long', on)}
            />
          </label>
          <label className="bold-lw-row">
            <span>Background commands</span>
            <input
              type="checkbox"
              role="switch"
              className="bold-lw-switch"
              checked={Boolean(now?.offered && now.background)}
              disabled={!on || acts.off.isPending}
              onChange={() => turn('background', now!.background)}
            />
          </label>
          {row('rules', 'Folder rules', now ? RULES_WORD[rules] : '', on && !rulesAllow(rules))}
          {row('commands', 'Commands without asking', now ? String(now.commands.length) : '')}
        </div>
      )}
      {open && now && (
        <LongWorkWindow
          key={open}
          window={open}
          name={agentDisplayName(agent)}
          {...{ agentId: agent.id, now, rules, acts, phone }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  )
}
