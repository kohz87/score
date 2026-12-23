import { engineOfRuntime, isCodingRuntime } from '../../engines/engine-of.ts'
import { engineLabel } from '../../engines/labels.ts'
import { isSwitched } from '../../engines/switches.ts'
import { ENGINE_CAPABILITIES, type AgentSummary, type WorkerReadiness } from '@score/contract'
import type { WorkerPolicy } from '../../runtimes/coding/policy.ts'
import { HttpError } from '../../errors.ts'
import type { QuotaSource } from './quota-guard.ts'

/** What the guard needs to know about coding agents; supplied by the composition root, absent where there is no coding runtime. */
export interface CodingWorkerFacts {
  /** The host supervises coding runs as systemd units and the capability check passes right now. */
  unitHost(): boolean
  agent(id: string): { runtime: string; permission: string } | undefined
  /** Preflight's view of a coding worker: readiness and the policy to approve (7.7b §3). */
  report(agentId: string): Promise<WorkerReport>
  /** The policy id of what would run now for a stored policy, every identity read again (sync; never throws on a mismatch). */
  checkPolicy(agentId: string, policy: WorkerPolicy): PolicyCheck
  /** Antigravity's quota for the quota guard (8.6); Claude Code and Codex readings are in the database. */
  quota?: QuotaSource
}

export interface WorkerReport {
  readiness: WorkerReadiness
  detail: string | null
  policy: WorkerPolicy | null
  policyId: string | null
  reach: string | null
  reachBeyondWorkspace: boolean
}
export type PolicyCheck =
  | { ok: true; id: string }
  | { ok: false; cause: 'agent_changed' | 'reach_unverifiable' | 'engine_off'; detail: string }

/** Permissions a coding worker may never run with: one rule for create, remap and the release check (7.7c F1 #1). */
export const isForbiddenPermission = (permission: string): boolean => permission === 'full'

export const forbiddenPermissionError = (agentIds: readonly string[]): HttpError =>
  new HttpError(
    422,
    'unsupported_agent',
    `${agentIds.join(', ')} ${agentIds.length > 1 ? 'have' : 'has'} full access. Job steps need a coding agent that is read-only or limited to its workspace: set Access to Read only (or Workspace write) on ${agentIds.length > 1 ? 'their pages' : 'its page'}.`,
  )

/** Coding runtimes that can take orchestration steps (7.7b §1). Antigravity may leave scheduled work behind its run. */
export const WORKER_RUNTIMES: readonly string[] = ['claude-code', 'codex']

/** "a Hermes or Score agent": the engines that can do this, for a sentence. The table of capabilities decides. */
export function agentsThat(can: 'lead' | 'worker'): string {
  const names = Object.entries(ENGINE_CAPABILITIES).flatMap(([engine, able]) =>
    // One that has to be switched on first is no advice.
    able[can] && !isSwitched(engine) ? [engineLabel(engine)] : [],
  )
  return `a ${names.join(', ').replace(/, ([^,]*)$/, ' or $1')} agent`
}

/**
 * Whether the agent's engine can't do this yet (RT-runtime.md 2.5). Coding agents have rules and sentences of their own. A
 * missing engine is read from the runtime; one this version doesn't run can do nothing. An agent that isn't on the team is
 * the preflight's to refuse.
 */
export const engineLacks = (
  agent: Pick<AgentSummary, 'runtime' | 'engine'> | undefined,
  what: 'lead' | 'worker',
): boolean => {
  if (agent === undefined || isCodingRuntime(agent.runtime)) return false
  const engine = agent.engine ?? engineOfRuntime(agent.runtime)
  return engine === null || !ENGINE_CAPABILITIES[engine][what]
}

/**
 * The orchestration guard (7.7b §1): the lead is never a coding agent, and its engine can lead; step agents may be Claude
 * Code or Codex workers with a `read-only` or `workspace-write` permission, on a host that runs coding turns as units, or
 * agents whose engine can take steps.
 */
export function assertOrchestrationWorkers(
  leadId: string,
  workerIds: readonly string[],
  agents: readonly Pick<AgentSummary, 'id' | 'runtime' | 'engine'>[],
  facts: CodingWorkerFacts | undefined,
): void {
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  if (isCodingRuntime(byId.get(leadId)?.runtime))
    throw new HttpError(
      422,
      'unsupported_agent',
      `${leadId} is a coding agent, which can’t lead a job. The lead has to be ${agentsThat('lead')}.`,
    )
  if (engineLacks(byId.get(leadId), 'lead'))
    throw new HttpError(422, 'unsupported_agent', `${leadId} can’t lead a job yet.`)
  const unable = [...new Set(workerIds)].filter((id) => engineLacks(byId.get(id), 'worker'))
  if (unable.length > 0)
    throw new HttpError(422, 'unsupported_agent', `${unable.join(', ')} can’t take job steps yet.`)
  const coding = [...new Set(workerIds)].filter((id) => isCodingRuntime(byId.get(id)?.runtime))
  if (coding.length === 0) return
  const unsupported = coding.filter(
    (id) => !WORKER_RUNTIMES.includes(byId.get(id)!.runtime!) || facts?.agent(id) === undefined,
  )
  if (unsupported.length > 0)
    throw new HttpError(
      422,
      'unsupported_agent',
      `${unsupported.join(', ')} can’t take orchestration steps. Choose ${agentsThat('worker')}.`,
    )
  const full = coding.filter((id) => isForbiddenPermission(facts!.agent(id)!.permission))
  if (full.length > 0) throw forbiddenPermissionError(full)
  if (!facts!.unitHost())
    throw new HttpError(
      422,
      'coding_workers_need_units',
      'Coding agents can take orchestration steps only where Score runs them as supervised system services, and this computer isn’t set up for that right now. Settings › Coding shows what is missing.',
    )
}
