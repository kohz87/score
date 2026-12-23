import type { AgentOperation, AgentPreview } from '@score/contract'
import { useRef } from 'react'
import { ProfileOperation } from '../routes/team/ProfileOperation.tsx'
import { addBlockReasons } from './bold-add-agent.ts'
import { RunsProgress, useRunsOnSetup } from './BoldAddAgentRuns.tsx'
import type { Runs, RunsOutcome } from './bold-add-agent-types.ts'
import type { AddAgent } from './use-add-agent.ts'

// What only a Hermes profile has: its changes are shown before they are made, and setting it up takes several steps.

const INHERITED: Readonly<Record<keyof AgentPreview['inherited'], string>> = {
  memories: 'Memories',
  skills: 'Skills',
  plugins: 'Plugins',
  approvalSettings: 'Approval settings',
  credentialsPresent: 'Credentials present (names only)',
}

export function ReviewChanges({
  preview,
  name,
  copies,
  ticks,
  setTicks,
}: {
  preview: AgentPreview
  name: string
  copies: boolean
  ticks: { inherits: boolean; reuse: boolean }
  setTicks: (ticks: { inherits: boolean; reuse: boolean }) => void
}) {
  return (
    <section className="bold-add-review" aria-labelledby="bold-add-review-title">
      <h3 id="bold-add-review-title">Review changes</h3>
      <ul>
        {preview.effects.map((effect) => (
          <li key={effect}>{effect}</li>
        ))}
      </ul>
      {copies && (
        <>
          <dl>
            {Object.entries(preview.inherited).map(([key, values]) => (
              <div key={key}>
                <dt>{INHERITED[key as keyof AgentPreview['inherited']]}</dt>
                <dd>{values.join(', ') || 'None'}</dd>
              </div>
            ))}
          </dl>
          <label className="check">
            <input
              type="checkbox"
              checked={ticks.inherits}
              onChange={(event) => setTicks({ ...ticks, inherits: event.target.checked })}
            />
            I’ve checked what this agent inherits.
          </label>
        </>
      )}
      {preview.reusesName && (
        <label className="check bold-add-reuse" data-protected="block">
          <input
            type="checkbox"
            checked={ticks.reuse}
            onChange={(event) => setTicks({ ...ticks, reuse: event.target.checked })}
          />
          Use the name {name} again. The removed agent’s messages, runs and reports keep it.
        </label>
      )}
    </section>
  )
}

export function BlockReasons({ hermes, name }: { hermes: AddAgent['hermes']; name: string }) {
  const { preview, ticks } = hermes.create
  if (!preview) return null
  const reasons = addBlockReasons(preview.blockers, hermes.chosen, ticks.inherits, hermes.runs, {
    id: name,
    needed: preview.reusesName === true,
    confirmed: ticks.reuse,
  })
  if (reasons.length === 0) return null
  return (
    <div className="bold-add-blockers" role="alert" data-protected="block">
      <strong>Why “Add agent” is off</strong>
      <ul>
        {reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
    </div>
  )
}

/** The steps of a profile that is being made or imported, and then where it runs. */
export function SettingUp({
  operation,
  status,
  runs,
  onDone,
}: {
  operation: AgentOperation
  status: { isError: boolean; refetch: () => unknown }
  runs: Runs
  onDone: (id: string, outcome: RunsOutcome) => void
}) {
  const finished = useRef(false)
  const id = operation.targetName
  const finish = (outcome: RunsOutcome) => {
    if (finished.current) return
    finished.current = true
    onDone(id, outcome)
  }
  const setup = useRunsOnSetup(operation.state === 'completed', id, runs, (runsOn) =>
    finish(runsOn ? { kind: 'saved', runsOn } : { kind: 'local' }),
  )
  return (
    <div className="bold-add-operation">
      <ProfileOperation operation={operation} />
      {status.isError && (
        <p role="alert">
          Couldn’t refresh progress.{' '}
          <button type="button" className="link" onClick={() => void status.refetch()}>
            Try again
          </button>
        </p>
      )}
      <RunsProgress setup={setup} />
      {setup.state === 'error' && (
        <button
          type="button"
          className="btn ghost"
          data-protected="inline-flex"
          onClick={() =>
            finish({
              kind: 'failed',
              reason: setup.error ?? 'Score couldn’t change where it runs.',
            })
          }
        >
          Continue on this machine
        </button>
      )}
    </div>
  )
}
