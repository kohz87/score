import {
  OrchAskArgsSchema,
  OrchAssignArgsSchema,
  OrchCancelArgsSchema,
  OrchCheckArgsSchema,
  OrchVoteArgsSchema,
  OrchFinishArgsSchema,
  OrchNoteArgsSchema,
  OrchPlanArgsSchema,
  OrchReceiptArgsSchema,
  OrchRequestApprovalArgsSchema,
} from '@score/contract'
import type { z } from 'zod'
import type { ToolName } from '../../domain/orchestration/commands.ts'
import type { Orchestrator } from '../../domain/orchestration/executor.ts'
import type { Caller, HandlerDeps, OwnTool } from './types.ts'

type ToolResult = Awaited<ReturnType<Orchestrator['handleTool']>>

export interface OrchestrationTool extends OwnTool<Record<string, unknown>> {
  run(caller: Caller, args: Record<string, unknown>, deps: HandlerDeps): Promise<ToolResult>
}

// `orch.*` (contract §14): they need the MCP access switch and an active per-turn capability for this agent, and not
// the writes switch (v3.1). Identity is still the token's agent; the capability binds the lead attempt.
const orch = (
  name: ToolName,
  description: string,
  shape: Record<string, z.ZodType>,
): OrchestrationTool => ({
  name,
  writes: false,
  description,
  input: shape,
  // Offered only with an orchestrator (handlers/index.ts).
  run: ({ agentId }, args, { orchestrator }) => orchestrator!.handleTool(agentId, name, args),
})

export const ORCHESTRATION_TOOLS: readonly OrchestrationTool[] = [
  orch(
    'orch.plan',
    'Record or replace the visible plan of the orchestration run. Executes nothing. Needs the capability from your turn input and a commandId.',
    OrchPlanArgsSchema.shape,
  ),
  orch(
    'orch.assign',
    'Queue a step for a team agent. Score validates it against the run limits, budget and gates; the step starts when its "after" steps succeeded. Use replaces to retry or replace a failed or stopped step. With role (search, grep or audit) the step goes to one of the job’s helpers, in their own slots and allowance. A coding agent that is low on its usage limit is refused with quota_low and the agents that still have room: choose another agent, or call again with ifQuotaLow "ask_owner" when no other agent can do the step, and the person decides.',
    OrchAssignArgsSchema.shape,
  ),
  orch(
    'orch.cancel',
    'Stop a step. If it has already started, Score stops it and starts nothing new in the run until it has ended or the person decides otherwise.',
    OrchCancelArgsSchema.shape,
  ),
  orch(
    'orch.ask',
    'Ask the person a question. Their answer arrives as data in your next turn; it never grants permission.',
    OrchAskArgsSchema.shape,
  ),
  orch(
    'orch.requestApproval',
    'Under the lead-asks policy: ask the person to approve a queued step before it starts.',
    OrchRequestApprovalArgsSchema.shape,
  ),
  orch('orch.note', 'Post a progress line into the run room.', OrchNoteArgsSchema.shape),
  orch(
    'orch.finish',
    'Finish the run: stops new work, retires queued steps and waits for started ones to end.',
    OrchFinishArgsSchema.shape,
  ),
  orch(
    'orch.vote',
    'Ask the helpers the same multiple-choice question (k answers, 3-7). A clear majority (70% or more) comes back as sharp; a split comes back to you (or goes to the person, if they chose that). The tally starts a new turn for you.',
    OrchVoteArgsSchema.shape,
  ),
  orch(
    'orch.check',
    'Run the check the person set for this job (a command such as the tests) in its workspace. It takes no command: only the person sets it. Its result starts a new turn for you. A successful finish needs it to pass after the last step ended.',
    OrchCheckArgsSchema.shape,
  ),
  orch(
    'orch.receipt',
    'Look up the stored receipt of an earlier command of this turn by its commandId (use after a reply was lost).',
    OrchReceiptArgsSchema.shape,
  ),
]
