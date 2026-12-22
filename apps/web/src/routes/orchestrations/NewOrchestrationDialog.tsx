import {
  ORCH_ACKNOWLEDGEMENT_TEXT,
  ORCH_DEFAULTS,
  ORCH_LIMITS,
  type AgentSummary,
  type CostSource,
  type GatePolicy,
  type PreflightCheck,
} from '@score/contract'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../../data/api.ts'
import { DIRECT_ONLY, isDirectOnly } from '../../bold/direct-only.ts'
import { useTurnedOffAgents } from '../team/turned-off.ts'
import { CodingWorkers, PreflightList } from './new-orchestration-checks.tsx'
import { describeCreateError } from './new-orchestration-errors.ts'
import { useCreateOrchestration, usePreflight } from './orchestration-queries.ts'
import { AgentChip } from './RunDecisions.tsx'
import './orchestrations.css'

const POLICIES: { id: GatePolicy; label: string }[] = [
  { id: 'every-step', label: 'Ask me before each step' },
  { id: 'lead-asks', label: 'Ask only when the lead asks' },
  { id: 'none', label: 'Never ask' },
]

const costSourceName: Record<CostSource, string> = {
  hermes: 'Hermes agents',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  score: 'Score agents',
}

export { CodingWorkers, PreflightList }
export { describeCreateError }

/** Start a run: goal, lead, allowed agents, limits, gate policy, the acknowledgement and the preflight result. */
export function NewOrchestrationDialog({
  agents,
  close,
  created,
  compact = false,
  initialGoal = '',
}: {
  agents: AgentSummary[]
  close: () => void
  created: (run: { id: string; briefId: string; roomId: string }) => void
  /** The chat-first view's version (PLAN 8.4): goal, lead, agents and an optional budget; defaults for the rest. */
  compact?: boolean
  initialGoal?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [goal, setGoal] = useState(initialGoal)
  const leads = agents.filter((agent) => !agent.runtime || agent.runtime === 'hermes')
  const [lead, setLead] = useState(leads[0]?.id ?? '')
  const [allowed, setAllowed] = useState<string[]>([])
  const [policy, setPolicy] = useState<GatePolicy>('every-step')
  const [budget, setBudget] = useState('')
  const [deadline, setDeadline] = useState('')
  const [maxSteps, setMaxSteps] = useState<number>(ORCH_DEFAULTS.maxSteps)
  const [maxTurns, setMaxTurns] = useState('')
  const [leadEstimate, setLeadEstimate] = useState<number>(ORCH_DEFAULTS.leadTurnEstimateUsd)
  const [stepEstimate, setStepEstimate] = useState<number>(ORCH_DEFAULTS.stepEstimateUsd)
  const [ack, setAck] = useState(false)
  const [codingSteps, setCodingSteps] = useState<number>(ORCH_DEFAULTS.codingSteps)
  const [unknownCost, setUnknownCost] = useState<CostSource[]>([])
  // 8.6: blank = each coding agent's own floor.
  const [quotaFloor, setQuotaFloor] = useState('')
  const quotaFloorValid =
    quotaFloor.trim() === '' ||
    (Number.isInteger(Number(quotaFloor)) && Number(quotaFloor) >= 0 && Number(quotaFloor) <= 50)
  // The policy ids the person accepted the reach of. A changed id is not covered: it has to be accepted again.
  const [reachAccepted, setReachAccepted] = useState<string[]>([])
  const create = useCreateOrchestration()
  const turnedOff = useTurnedOffAgents(agents)
  const allowedFor = allowed.filter((id) => id !== lead)
  const preflight = usePreflight(lead, allowedFor)
  useEffect(() => {
    dialog.current?.showModal?.()
  }, [])

  const workers = preflight.data?.workers ?? []
  const reachIds = workers.flatMap((worker) =>
    worker.reachBeyondWorkspace && worker.policyId ? [worker.policyId] : [],
  )
  const reachCovered = reachIds.every((id) => reachAccepted.includes(id))
  const costSources: CostSource[] = ['hermes', ...new Set(workers.map((worker) => worker.runtime))]
  const notes = preflight.data?.gatePolicyNotes
  // A refused check (a coding agent this computer can't run, say) blocks the start just like a failed one.
  const blocked = preflight.data ? !preflight.data.ok : preflight.isError
  const failed =
    create.error instanceof ApiError && create.error.code === 'preflight_failed'
      ? (create.error.details as { checks?: PreflightCheck[] } | undefined)?.checks
      : undefined

  function submit(event: FormEvent) {
    event.preventDefault()
    create.mutate(
      {
        goal: goal.trim(),
        leadAgentId: lead,
        allowedAgents: allowedFor,
        gatePolicy: policy,
        ...(budget !== '' && Number(budget) > 0 ? { budgetUsd: Number(budget) } : {}),
        ...(deadline !== '' ? { deadlineAt: new Date(deadline).toISOString() } : {}),
        maxSteps,
        maxLeadTurns: maxTurns === '' ? null : Number(maxTurns),
        maxConcurrentSteps: ORCH_DEFAULTS.maxConcurrentSteps,
        leadTurnEstimateUsd: leadEstimate,
        stepEstimateUsd: stepEstimate,
        acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT },
        ...(workers.length > 0
          ? {
              codingPolicies: Object.fromEntries(
                workers.flatMap((worker) =>
                  worker.policyId ? [[worker.agentId, worker.policyId] as const] : [],
                ),
              ),
              codingSteps,
              ...(quotaFloor.trim() !== '' && quotaFloorValid
                ? { quotaFloorPercent: Number(quotaFloor) }
                : {}),
              ...(reachIds.length > 0 ? { acknowledgeCodingReach: { policyIds: reachIds } } : {}),
              ...(unknownCost.length > 0 ? { acceptUnknownCost: unknownCost } : {}),
            }
          : {}),
      },
      {
        // The policy a worker was approved with moved on: look again before the person decides.
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'policy_changed') void preflight.refetch()
        },
        onSuccess: ({ orchestration }) =>
          created({
            id: orchestration.id,
            briefId: orchestration.briefId,
            roomId: orchestration.roomId,
          }),
      },
    )
  }

  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="orch-dialog"
      aria-labelledby="orch-new-title"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div className="orch-dialog-head">
        <h2 id="orch-new-title">New orchestration</h2>
        <button type="button" onClick={close}>
          Close
        </button>
      </div>
      <p className="orch-muted">
        {compact
          ? 'A lead agent works through the goal with the agents you pick, and the updates arrive in this chat.'
          : 'A lead agent decides the steps while it works, hands them to team agents and asks you when it needs to. Score checks every request the lead makes.'}
      </p>
      {/* One decision: the approval policy, the reach and risk of the coding agents, the spend choices, the limits and
          the button that commits them (data-decision), so a theme can't hide one while the person starts the run. */}
      <form onSubmit={submit} className="orch-form" data-decision>
        <label className="orch-field">
          <span>Goal</span>
          <textarea
            required
            rows={4}
            value={goal}
            maxLength={ORCH_LIMITS.goalBytes}
            onChange={(event) => setGoal(event.target.value)}
          />
        </label>
        <label className="orch-field">
          <span>Lead</span>
          <select value={lead} onChange={(event) => setLead(event.target.value)}>
            {leads.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="orch-field">
          <legend>Agents the lead may hand work to (up to {ORCH_LIMITS.maxAllowedAgents})</legend>
          <div className="orch-agent-pick">
            {agents
              .filter((agent) => agent.id !== lead)
              .map((agent) => (
                <label key={agent.id} className="orch-check">
                  <input
                    type="checkbox"
                    disabled={
                      agent.runtime === 'antigravity' ||
                      turnedOff.has(agent.id) ||
                      isDirectOnly(agent)
                    }
                    checked={allowed.includes(agent.id)}
                    onChange={(event) =>
                      setAllowed((list) =>
                        event.target.checked
                          ? [...list, agent.id]
                          : list.filter((id) => id !== agent.id),
                      )
                    }
                  />
                  <AgentChip agentId={agent.id} agents={agents} />
                  {turnedOff.has(agent.id) && <small className="orch-muted">turned off</small>}
                  {isDirectOnly(agent) && <small className="orch-muted">{DIRECT_ONLY}</small>}
                </label>
              ))}
          </div>
          <small className="orch-muted">
            The lead itself isn’t on the list. Only Hermes agents can lead. Hermes and Codex agents
            can take steps.
          </small>
        </fieldset>
        {!compact && (
          <fieldset className="orch-field orch-approvals" data-protected="flex">
            <legend>Approvals</legend>
            {POLICIES.map((item) => (
              <label key={item.id} className="orch-check orch-policy">
                <input
                  type="radio"
                  name="orch-policy"
                  checked={policy === item.id}
                  onChange={() => setPolicy(item.id)}
                />
                <span>
                  <strong>{item.label}</strong>
                  {notes && <small>{notes[item.id]}</small>}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="orch-row orch-limits" data-protected="flex">
          <label className="orch-field">
            <span>Budget in USD (optional)</span>
            <input
              inputMode="decimal"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
            />
          </label>
          {!compact && (
            <label className="orch-field">
              <span>Deadline (optional)</span>
              <input
                type="datetime-local"
                value={deadline}
                onChange={(event) => setDeadline(event.target.value)}
              />
            </label>
          )}
        </div>
        {!compact && (
          <details className="orch-limits" data-protected="block">
            <summary>Limits and estimates</summary>
            <p className="orch-muted">
              Estimates are per lead turn and per step. Score reserves them against the budget
              before work starts and replaces them with the real spend afterwards.
            </p>
            <div className="orch-row">
              <label className="orch-field">
                <span>Most steps</span>
                <input
                  type="number"
                  min={1}
                  max={ORCH_LIMITS.maxSteps}
                  value={maxSteps}
                  onChange={(event) => setMaxSteps(Number(event.target.value))}
                />
              </label>
              <label className="orch-field">
                <span>Most lead turns</span>
                <input
                  type="number"
                  min={1}
                  max={ORCH_LIMITS.maxLeadTurns}
                  placeholder="No limit"
                  value={maxTurns}
                  onChange={(event) => setMaxTurns(event.target.value)}
                />
              </label>
              <label className="orch-field">
                <span>Estimate per lead turn (USD)</span>
                <input
                  type="number"
                  min={0.01}
                  step={0.01}
                  value={leadEstimate}
                  onChange={(event) => setLeadEstimate(Number(event.target.value))}
                />
              </label>
              {workers.length > 0 && (
                <label className="orch-field">
                  <span>Most coding steps</span>
                  <input
                    type="number"
                    min={1}
                    max={ORCH_LIMITS.maxCodingSteps}
                    value={codingSteps}
                    onChange={(event) => setCodingSteps(Number(event.target.value))}
                  />
                </label>
              )}
              {workers.length > 0 && (
                <label className="orch-field">
                  <span>Quota floor (%): leave blank to use each coding agent’s own</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    inputMode="numeric"
                    value={quotaFloor}
                    aria-invalid={!quotaFloorValid}
                    onChange={(event) => setQuotaFloor(event.target.value)}
                  />
                </label>
              )}
              <label className="orch-field">
                <span>Estimate per step (USD)</span>
                <input
                  type="number"
                  min={0.01}
                  step={0.01}
                  value={stepEstimate}
                  onChange={(event) => setStepEstimate(Number(event.target.value))}
                />
              </label>
            </div>
          </details>
        )}

        <section aria-label="Before it starts">
          <h3>Before it starts</h3>
          {preflight.isPending && lead !== '' && <p role="status">Checking…</p>}
          {preflight.isError && (
            <p role="alert" className="orch-error">
              {preflight.error instanceof ApiError
                ? describeCreateError(preflight.error)
                : 'Couldn’t run the checks.'}
            </p>
          )}
          {preflight.data && <PreflightList checks={preflight.data.checks} />}
          {workers.length > 0 && (
            <CodingWorkers
              workers={workers}
              agents={agents}
              accepted={reachIds.length > 0 && reachCovered}
              onAccept={(accepted) => setReachAccepted(accepted ? reachIds : [])}
            />
          )}
          {workers.length > 0 && (
            <fieldset className="orch-field orch-spend" data-protected="flex">
              <legend>If the cost of some work can’t be worked out</legend>
              <small className="orch-muted">
                This only matters when you set a budget. Without it, the run goes on either way.
              </small>
              {costSources.map((source) => (
                <label key={source} className="orch-check">
                  <input
                    type="checkbox"
                    checked={unknownCost.includes(source)}
                    onChange={(event) =>
                      setUnknownCost((list) =>
                        event.target.checked
                          ? [...list, source]
                          : list.filter((item) => item !== source),
                      )
                    }
                  />
                  <span>Keep going when the cost of {costSourceName[source]} is unknown</span>
                </label>
              ))}
            </fieldset>
          )}
          {!compact && (
            <p className="orch-muted">
              Watch also shows the agent’s other work; it can’t show a single run on its own.
            </p>
          )}
        </section>

        <label className="orch-check orch-ack" data-protected="any">
          <input type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} />
          <span>{ORCH_ACKNOWLEDGEMENT_TEXT}</span>
        </label>

        {create.isError && (
          <div role="alert" className="orch-error">
            <p>{describeCreateError(create.error)}</p>
            {failed && <PreflightList checks={failed} />}
          </div>
        )}
        <div className="orch-actions orch-start" data-protected="flex">
          <button
            type="submit"
            className="orch-primary"
            disabled={
              create.isPending ||
              !ack ||
              goal.trim() === '' ||
              allowedFor.length === 0 ||
              blocked ||
              !quotaFloorValid ||
              !reachCovered
            }
          >
            {create.isPending ? 'Starting…' : 'Start orchestration'}
          </button>
          {blocked && <span className="orch-muted">Fix the missing items above first.</span>}
        </div>
      </form>
    </dialog>
  )
}
