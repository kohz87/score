import { isPhone, SUBAGENT_LIMITS, type AgentDetail } from '@score/contract'
import { useId, useState } from 'react'
import { useMediaQuery } from '../../data/use-media.ts'
import { MoreCard, Fail, problem } from '../agent-more/MoreCard.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { atOnceIn } from './subagent-model.ts'
import { useAgentSubagents, useSaveAgentSubagents } from './subagent-queries.ts'
import '../long-work/long-work.css'

/**
 * "Own sub-agents" of a coding agent (decision 245): the same settings as in Runs on, beside its tools. Nothing moves when the switch
 * is turned: the number below it stays where it is (decision 270).
 */
export function OwnSubagentsCard({ agent }: { agent: AgentDetail }) {
  const { data, isError } = useAgentSubagents(agent.id)
  const save = useSaveAgentSubagents(agent.id)
  const id = useId()
  const small = useMediaQuery('(max-width: 860px)')
  const phone = small || isPhone(navigator.userAgent)
  // What was just chosen, until the answer is there.
  const atOnce = (save.isPending && save.variables.maxConcurrent) || data?.maxConcurrent
  return (
    <MoreCard id="agent-own-subagents" title="Own sub-agents" protectedKind="flex">
      {isError ? (
        <Fail>Couldn’t load the subagent settings.</Fail>
      ) : data?.control === 'none' ? (
        <p className="small muted">Score can’t turn them off for this agent yet.</p>
      ) : (
        <>
          <label className="bold-lw-row">
            <b>May split up its work</b>
            <input
              type="checkbox"
              role="switch"
              className="bold-lw-switch"
              aria-describedby={id}
              checked={data?.enabled ?? false}
              disabled={!data || save.isPending}
              onChange={(event) => save.mutate({ enabled: event.target.checked })}
            />
          </label>
          {phone ? (
            <p className="bold-lw-row bold-lw-once" data-off={!data?.enabled || undefined}>
              <span>At once</span>
              <span className="bold-lw-value">{atOnce}</span>
            </p>
          ) : (
            <label className="bold-lw-row bold-lw-once" data-off={!data?.enabled || undefined}>
              <span>At once</span>
              <AtOnce
                value={atOnce}
                disabled={!data?.enabled}
                onChange={(maxConcurrent) => save.mutate({ maxConcurrent })}
              />
            </label>
          )}
          <p id={id} className="small muted">
            They have no more access than {agentDisplayName(agent)}.
          </p>
        </>
      )}
      {save.isError && <Fail>{problem(save.error, 'Couldn’t save this. Try again.')}</Fail>}
    </MoreCard>
  )
}

/** Counts once it is left, or after Enter, as a time in the rules does; what is no number from 1 to 16 is put back. */
function AtOnce({
  value,
  disabled,
  onChange,
}: {
  value: number | undefined
  disabled: boolean
  onChange: (value: number) => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const done = () => {
    const next = typed === null ? null : atOnceIn(typed)
    setTyped(null)
    if (next !== null && next !== value) onChange(next)
  }
  return (
    <input
      type="number"
      inputMode="numeric"
      className="field"
      min={1}
      max={SUBAGENT_LIMITS.maxConcurrent}
      disabled={disabled}
      aria-invalid={typed !== null && atOnceIn(typed) === null}
      value={typed ?? value ?? ''}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={done}
      onKeyDown={(event) => {
        if (event.key === 'Enter') done()
      }}
    />
  )
}
