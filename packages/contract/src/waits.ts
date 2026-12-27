import type { Job } from './exchanges.ts'
import type { McpServer } from './mcp-servers.ts'
import type { NeedsYou, OrchestrationDetail } from './orchestration.ts'
import type { WorkflowNeedsYou, WorkflowRunDetail } from './workflows.ts'

// What of the runs, the connectors and the work of triggers waits for a person: one set of rules for the bell of Score's pages and
// for the bell of the app, so that both show the same (decision 234).

export type OrchestrationNeedEntry = {
  key: string
  item: NeedsYou
  fenceStepId?: string
}

/** One card per item the run asks for; a cancelled step that is also unconfirmed stays one card with both choices. */
export function orchestrationNeedEntries(
  run: Pick<OrchestrationDetail, 'needsYou'>,
): OrchestrationNeedEntry[] {
  const unknownIds = new Set(
    run.needsYou.flatMap((item) => (item.kind === 'unknown' ? [item.attemptId] : [])),
  )
  const entries: OrchestrationNeedEntry[] = []
  for (const item of run.needsYou) {
    if (item.kind === 'cancel_fence' && unknownIds.has(item.attemptId)) continue
    if (item.kind === 'unknown') {
      const fence = run.needsYou.find(
        (entry) => entry.kind === 'cancel_fence' && entry.attemptId === item.attemptId,
      )
      entries.push({
        key: `unknown-${item.attemptId}`,
        item,
        ...(fence?.kind === 'cancel_fence' ? { fenceStepId: fence.stepId } : {}),
      })
    } else {
      entries.push({ key: `${item.kind}-${needId(item)}`, item })
    }
  }
  return entries
}

export type WorkflowNeedEntry = {
  key: string
  item: WorkflowNeedsYou
  fenceStepId?: string
}

type WorkflowRunNeeds = Pick<WorkflowRunDetail, 'needsYou' | 'status'>

/**
 * The items of a run that can still be acted on: once it stops, only work winding down keeps its card. The server goes
 * on listing a retry it would refuse, so nothing else reads a workflow run's `needsYou`.
 */
export function workflowNeeds(run: WorkflowRunNeeds): WorkflowNeedsYou[] {
  const deciding = run.status === 'running' || run.status === 'paused'
  return run.needsYou.filter(
    (item) =>
      deciding || item.kind === 'unknown' || item.kind === 'cancel_fence' || item.kind === 'fence',
  )
}

/** What the workflow still asks of the person, one entry per card. */
export function workflowNeedEntries(run: WorkflowRunNeeds): WorkflowNeedEntry[] {
  const items = workflowNeeds(run)
  const unknownIds = new Set(
    items.flatMap((item) => (item.kind === 'unknown' ? [item.attemptId] : [])),
  )
  const entries: WorkflowNeedEntry[] = []
  for (const item of items) {
    if (item.kind === 'cancel_fence' && unknownIds.has(item.attemptId)) continue
    if (item.kind === 'unknown') {
      const fence = items.find(
        (entry) => entry.kind === 'cancel_fence' && entry.attemptId === item.attemptId,
      )
      entries.push({
        key: `unknown-${item.attemptId}`,
        item,
        ...(fence?.kind === 'cancel_fence' ? { fenceStepId: fence.stepId } : {}),
      })
    } else {
      entries.push({ key: `${item.kind}-${needId(item)}`, item })
    }
  }
  return entries
}

function needId(item: NeedsYou | WorkflowNeedsYou): string {
  switch (item.kind) {
    case 'gate':
      return item.gateId
    case 'inquiry':
      return item.inquiryId
    case 'budget':
    case 'paused':
    case 'fence':
      return item.reason
    case 'stuck':
      return item.since
    case 'unknown':
      return item.attemptId
    case 'cancel_fence':
      return item.stepId
    case 'remap':
      return item.agentId
    case 'policy_changed':
      return item.stepId
    case 'coding_limit':
      return 'coding_limit' in item && 'stepId' in item ? item.stepId : 'run'
    case 'quota_low':
      return 'stepId' in item ? item.stepId : item.nodeId
    case 'retry':
    case 'refusal_limit':
    case 'coding_agent_changed':
    case 'coding_held_back':
    case 'node_inputs_withdrawn':
      return item.nodeId
  }
}

/** Jobs whose finished result waits on the person to send it back. A closed job asks nothing until it is reopened. */
export function reportBackWaiting<J extends Pick<Job, 'state' | 'reportBack'>>(
  jobs: readonly J[],
): J[] {
  return jobs.filter(
    (job) =>
      job.state !== 'closed' &&
      (job.reportBack?.state === 'needs_ok' || job.reportBack?.state === 'not_confirmed'),
  )
}

/** The sign-ins that ended by themselves, one for each however many connectors share it; the newest first. */
export interface EndedSignIn {
  group: string
  /** The connector its card opens. */
  id: string
  names: string[]
  since: string
}
export function endedSignIns(
  servers: readonly Pick<McpServer, 'id' | 'label' | 'signIn'>[],
): EndedSignIn[] {
  const ended = new Map<string, EndedSignIn>()
  for (const { id, label, signIn } of servers) {
    // A client that was refused waits for a person too: nobody else can give another.
    if (signIn?.state !== 'again' && signIn?.trouble !== 'client') continue
    const known = ended.get(signIn.group)
    if (known) known.names.push(label)
    else
      ended.set(signIn.group, {
        group: signIn.group,
        id,
        names: [label],
        since: signIn.since ?? '',
      })
  }
  return [...ended.values()].sort((a, b) => b.since.localeCompare(a.since))
}

/** The programs that wait for a person's yes, for the bell: the newest first. */
export interface WaitingProgram {
  id: string
  name: string
  since: string
}
export const waitingPrograms = (
  servers: readonly Pick<McpServer, 'id' | 'label' | 'program'>[],
): WaitingProgram[] =>
  servers
    .flatMap(({ id, label, program }) =>
      program?.state === 'approve' ? [{ id, name: label, since: program.changedAt ?? '' }] : [],
    )
    .sort((a, b) => b.since.localeCompare(a.since))
