import { z } from 'zod'

const ContentBlock = z.object({ type: z.string() }).loose()
const TextBlock = z.object({ type: z.literal('text'), text: z.string() })
const ThinkingBlock = z.object({ type: z.literal('thinking'), thinking: z.string() })
const ToolUseBlock = z.object({
  type: z.literal('tool_use'),
  id: z.string().min(1),
  name: z.string().min(1),
  input: z.unknown().optional(),
})
const ToolResultBlock = z.object({
  type: z.literal('tool_result'),
  tool_use_id: z.string().min(1),
  is_error: z.boolean().optional(),
  content: z.unknown().optional(),
})
// 3.14.1 (decision 151): Claude Code's own advisor (`--advisor`, 2.1.312, real capture 2026-10-28). A consult is a server tool
// call named `advisor` with no input, answered in the same message by an `advisor_tool_result` whose advice is encrypted for
// the model (`advisor_redacted_result`): Score sees that the worker asked, never what the advisor said.
const AdvisorUseBlock = z.object({
  type: z.literal('server_tool_use'),
  id: z.string().min(1),
  name: z.literal('advisor'),
})
const AdvisorResultBlock = z.object({
  type: z.literal('advisor_tool_result'),
  tool_use_id: z.string().min(1),
  content: z.object({ type: z.string().min(1) }).loose(),
})
const Envelope = z.object({ type: z.string() }).loose()
const InitEvent = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  session_id: z.string().min(1),
  model: z.string().optional(),
})
const MessageEvent = z.object({
  type: z.enum(['assistant', 'user']),
  message: z.object({ content: z.union([z.string(), z.array(ContentBlock)]) }).loose(),
})
const ResultEvent = z.object({
  type: z.literal('result'),
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  session_id: z.string().optional(),
  total_cost_usd: z.number().finite().nonnegative().optional(),
  ttft_ms: z.number().finite().nonnegative().optional(),
  // Read by claude-usage.ts, so that an odd one costs only the count and never the turn.
  modelUsage: z.unknown().optional(),
  usage: z
    .object({
      input_tokens: z.number().finite().nonnegative().optional(),
      output_tokens: z.number().finite().nonnegative().optional(),
      cache_creation_input_tokens: z.number().finite().nonnegative().optional(),
      cache_read_input_tokens: z.number().finite().nonnegative().optional(),
    })
    .loose()
    .optional(),
})

// Records and blocks Score knows it can ignore, named explicitly (FW #5): notices and partial stream events that carry
// neither the answer nor a failure. Anything else Score can't understand is loss for the whole attempt (it could have
// been the final result or the error that contradicts an earlier success), but for a new kind that hides nothing (255).
// `tool_use_summary`: a line about what was done, for a list of it; the calls themselves have their own records.
const IGNORABLE_RECORDS = new Set([
  ...['stream_event', 'rate_limit_event', 'keep_alive', 'tool_use_summary'],
])
// System records that are notices (hooks, a retried request, status). Validated: a known subtype that reports an error,
// an unknown subtype, or any system record after the result could be the failure that contradicts the verdict (FV #3).
const IGNORABLE_SYSTEM = new Set([
  'hook_started',
  'hook_response',
  // Sent by Claude Code 2.x right after init, before the answer (seen in a real read-only turn, 2026-10-13).
  'commands_changed',
  'hook_progress',
  'api_retry',
  'status',
  'compact_boundary',
  // 3.8.2 (owner: opus55's reviews all "failed"): print-mode notices in Claude Code 2.1.311's own code. A thinking-token
  // estimate, a tool call the permission rules refused (the turn goes on; the result still decides), and sub-agent
  // bookkeeping. None carries the answer or the turn's failure.
  'thinking_tokens',
  'permission_denied',
  'background_tasks_changed',
])

const SystemNotice = z.object({
  type: z.literal('system'),
  subtype: z.string().min(1),
  is_error: z.boolean().optional(),
})
// Sub-agent records (Claude Code 2.1.302, real capture 2026-10-17). Exactly the captured shapes; a record that does not
// match falls through to the system-notice rule and is loss. They describe the sub-agent only, never the turn.
const Count = z.number().finite().nonnegative()
const SubUsage = z.object({ total_tokens: Count, tool_uses: Count, duration_ms: Count }).loose()
const TaskStarted = z.object({
  type: z.literal('system'),
  subtype: z.literal('task_started'),
  task_id: z.string().min(1),
  tool_use_id: z.string().min(1),
  description: z.string(),
  subagent_type: z.string().optional(),
  is_error: z.boolean().optional(),
})
const TaskProgress = z.object({
  type: z.literal('system'),
  subtype: z.literal('task_progress'),
  task_id: z.string().min(1),
  tool_use_id: z.string().min(1),
  description: z.string().optional(),
  subagent_type: z.string().optional(),
  usage: SubUsage,
  is_error: z.boolean().optional(),
})
const TaskUpdated = z.object({
  type: z.literal('system'),
  subtype: z.literal('task_updated'),
  task_id: z.string().min(1),
  patch: z.object({ status: z.string().min(1).optional() }).loose(),
  is_error: z.boolean().optional(),
})
const TaskNotification = z.object({
  type: z.literal('system'),
  subtype: z.literal('task_notification'),
  task_id: z.string().min(1),
  tool_use_id: z.string().min(1),
  status: z.string().min(1),
  usage: SubUsage.optional(),
  is_error: z.boolean().optional(),
})
// A task that no tool call began, such as the reviewer of `/code-review` (2.1.358, recorded 2026-12-28): the same records
// without `tool_use_id`. It has no row in the chat.
const NoError = { is_error: z.literal(false).optional() }
const OwnTaskStarted = TaskStarted.extend({ ...NoError, tool_use_id: z.undefined().optional() })
// A command is such a task too, in the background and after some seconds in front. Its row is that of its tool call, which
// already says how it ended: it is no sub-agent.
const CommandTaskStarted = TaskStarted.extend({ ...NoError, task_type: z.literal('local_bash') })
const AnyCall = { ...NoError, tool_use_id: z.string().min(1).optional() }
const RowlessTaskNews = z.union([
  TaskProgress.extend(AnyCall),
  TaskUpdated.extend(AnyCall),
  TaskNotification.extend(AnyCall),
])
/** What a session that was killed says first when it goes on: of each command that was open then, that it is gone. */
const LeftOpen = TaskNotification.extend({
  ...AnyCall,
  status: z.literal('stopped'),
  reason: z.literal('unfinished_at_resume'),
})
/**
 * The result of the turn in which Claude Code only took note of that: no turn of the model, no words. The answer to the
 * message comes after it, with a result of its own (2.1.358, recorded 2026-12-28).
 */
const NotedResult = z.object({
  type: z.literal('result'),
  subtype: z.literal('success'),
  is_error: z.literal(false),
  num_turns: z.literal(0),
  result: z.string().regex(/^\s*$/),
  origin: z.object({ kind: z.literal('task-notification') }).loose(),
})
/**
 * Records of ordinary work that hold neither the answer nor a failure (2.1.358, recorded 2026-12-28): a check of the project
 * that was late, a sign of life every 30 seconds of a command in front, a commit. Read by their whole shape, not by name only.
 */
const WorkNotice = z.union([
  z.object({
    type: z.literal('system'),
    subtype: z.literal('informational'),
    tag: z.literal('hook_no_verdict'),
    hook_no_verdict: z.object({ hook_event: z.string().min(1) }).loose(),
    is_error: z.literal(false).optional(),
  }),
  z.object({
    type: z.literal('system'),
    subtype: z.literal('vcs_state_changed'),
    kind: z.string().min(1),
    is_error: z.literal(false).optional(),
  }),
  z.object({
    type: z.literal('tool_progress'),
    tool_use_id: z.string().min(1),
    tool_name: z.string().min(1),
    elapsed_time_seconds: Count,
    is_error: z.literal(false).optional(),
  }),
])
const IGNORABLE_BLOCKS = new Set(['image', 'redacted_thinking', 'document'])
// The kinds Score reads. One of these in another shape is never "new": it is loss, as before (decision 255).
const KNOWN_BLOCKS = new Set([
  ...IGNORABLE_BLOCKS,
  ...['text', 'thinking', 'tool_use', 'tool_result', 'server_tool_use', 'advisor_tool_result'],
])
const KNOWN_RECORDS = new Set([
  ...IGNORABLE_RECORDS,
  ...['system', 'assistant', 'user', 'result', 'tool_progress'],
])

export {
  AdvisorResultBlock,
  AdvisorUseBlock,
  CommandTaskStarted,
  ContentBlock,
  Envelope,
  IGNORABLE_BLOCKS,
  IGNORABLE_RECORDS,
  IGNORABLE_SYSTEM,
  InitEvent,
  KNOWN_BLOCKS,
  KNOWN_RECORDS,
  LeftOpen,
  MessageEvent,
  NotedResult,
  OwnTaskStarted,
  ResultEvent,
  RowlessTaskNews,
  SystemNotice,
  TaskNotification,
  TaskProgress,
  TaskStarted,
  TaskUpdated,
  TextBlock,
  ThinkingBlock,
  ToolResultBlock,
  ToolUseBlock,
  WorkNotice,
}
