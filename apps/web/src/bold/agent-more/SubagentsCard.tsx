import { useState } from 'react'
import { type AgentDetail, type AgentSubagents } from '@score/contract'
import { atOnceIn } from '../subagents/subagent-model.ts'
import { useAgentSubagents, useSaveAgentSubagents } from '../subagents/subagent-queries.ts'
import { agentCan, isCodingProgram } from '../agent-page/engine-sections.ts'
import { Fail, Loading, MoreCard, problem } from './MoreCard.tsx'

/** A whole number from a text field, or null when blank or not a whole number. */
const whole = (text: string): number | null => {
  const value = Number(text)
  return text.trim() !== '' && Number.isInteger(value) ? value : null
}

/** The contract's limits for `steps` and `time` (AgentSubagentsRequest: steps 1–1000, seconds 1–86400). */
const MAX_STEPS = 1000
const MAX_SECONDS = 86_400

/**
 * SA.3 part 10 (decision 173): the agent's ceiling for its subagents. Codex has none
 * (SubagentsRow says so). A job or a chat can only narrow what is set here. Helpers of Score's own
 * agents work with the agent's model and Score's own limits of steps and time, and Claude Code chooses these itself, so those three
 * fields are drawn for Hermes only.
 */
export function SubagentsCard({ agent }: { agent: AgentDetail }) {
  const query = useAgentSubagents(agent.id)
  return (
    <MoreCard id="agent-subagents" title="Subagents">
      {query.isPending && <Loading what="subagent settings" />}
      {query.isError && (
        <Fail>
          Couldn’t load the subagent settings.{' '}
          <button type="button" className="link" onClick={() => void query.refetch()}>
            Try again
          </button>
        </Fail>
      )}
      {query.data && (
        <SubagentsForm
          key={JSON.stringify(query.data)}
          agentId={agent.id}
          agentName={agent.name}
          coding={isCodingProgram(agent)}
          atOnceOnly={isCodingProgram(agent) || agentCan(agent, 'ownProviders')}
          value={query.data}
        />
      )}
    </MoreCard>
  )
}

function SubagentsForm({
  agentId,
  agentName,
  coding,
  atOnceOnly,
  value,
}: {
  agentId: string
  agentName: string
  coding: boolean
  /** The other limits of its helpers aren't a person's to set. */
  atOnceOnly: boolean
  value: AgentSubagents
}) {
  const save = useSaveAgentSubagents(agentId)
  const [enabled, setEnabled] = useState(value.enabled)
  const [atOnce, setAtOnce] = useState(String(value.maxConcurrent))
  const [model, setModel] = useState(value.model ?? '')
  const [steps, setSteps] = useState(
    value.maxIterations === null ? '' : String(value.maxIterations),
  )
  const [minutes, setMinutes] = useState(
    value.timeoutSeconds === null ? '' : String(value.timeoutSeconds / 60),
  )
  const concurrent = atOnceIn(atOnce)
  const stepCount = steps.trim() === '' ? null : whole(steps)
  const seconds = minutes.trim() === '' ? null : Math.round(Number(minutes) * 60)
  const stepsOk =
    steps.trim() === '' || (stepCount !== null && stepCount >= 1 && stepCount <= MAX_STEPS)
  const minutesOk =
    minutes.trim() === '' || (seconds !== null && seconds >= 1 && seconds <= MAX_SECONDS)
  const valid = concurrent !== null && stepsOk && minutesOk
  const submit = () => {
    if (!valid) return
    if (atOnceOnly) {
      save.mutate({ enabled, maxConcurrent: concurrent })
      return
    }
    save.mutate({
      enabled,
      maxConcurrent: concurrent,
      model: model.trim() === '' ? null : model.trim(),
      // Blank steps leave the agent's own value as it is: the contract has no null for them.
      ...(stepCount === null ? {} : { maxIterations: stepCount }),
      timeoutSeconds: seconds,
    })
  }
  const edit = (set: (text: string) => void) => (text: string) => {
    set(text)
    save.reset()
  }
  return (
    <form
      className="bold-mc-form"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <label className="check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => {
            setEnabled(event.target.checked)
            save.reset()
          }}
        />
        Allow subagents
      </label>
      <p className="small muted">
        Helpers {agentName} can spin up for one task. They report back to {agentName} and never join
        a chat. A job or chat can lower these limits, not raise them.
      </p>
      <label className="lab" htmlFor={`subagents-once-${agentId}`}>
        At once
      </label>
      <input
        id={`subagents-once-${agentId}`}
        className="field"
        inputMode="numeric"
        aria-invalid={concurrent === null}
        value={atOnce}
        onChange={(event) => edit(setAtOnce)(event.target.value)}
      />
      {!atOnceOnly && (
        <>
          <label className="lab" htmlFor={`subagents-model-${agentId}`}>
            Model
          </label>
          <input
            id={`subagents-model-${agentId}`}
            className="field"
            placeholder={`Same as ${agentName}`}
            value={model}
            onChange={(event) => edit(setModel)(event.target.value)}
          />
          <label className="lab" htmlFor={`subagents-steps-${agentId}`}>
            Steps for each
          </label>
          <input
            id={`subagents-steps-${agentId}`}
            className="field"
            inputMode="numeric"
            aria-invalid={!stepsOk}
            value={steps}
            onChange={(event) => edit(setSteps)(event.target.value)}
          />
          <label className="lab" htmlFor={`subagents-time-${agentId}`}>
            Time for each (minutes)
          </label>
          <input
            id={`subagents-time-${agentId}`}
            className="field"
            inputMode="decimal"
            placeholder="No limit"
            aria-invalid={!minutesOk}
            value={minutes}
            onChange={(event) => edit(setMinutes)(event.target.value)}
          />
        </>
      )}
      <p className="small muted">
        {coding
          ? 'Score can turn them off, stop them, and pause the job at its total.'
          : `Subagents can’t spawn their own, ask you questions directly, write ${agentName}’s memory or send messages. Their risky commands come to you as approvals.`}
      </p>
      <span className="row">
        <button type="submit" className="btn primary" disabled={save.isPending || !valid}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        {save.isSuccess && (
          <span role="status" className="small muted">
            Subagent settings saved.
          </span>
        )}
      </span>
      {save.isError && (
        <Fail>{problem(save.error, 'Couldn’t save the subagent settings. Try again.')}</Fail>
      )}
    </form>
  )
}
