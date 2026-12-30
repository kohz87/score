import { z } from 'zod'

// Records of Claude Code that only come with its input kept open or its state switched on (2.1.358, recorded 2026-12-28,
// docs/runbooks/LW-1-real-check.md). Read by their whole shape: an odd one is loss, as with every other record.

const Id = z.string().min(1).max(200)

const StateChanged = z.object({
  type: z.literal('system'),
  subtype: z.literal('session_state_changed'),
  state: z.enum(['running', 'requires_action', 'idle']),
})
/** What becomes of a message that Score sent, by the uuid it was sent with. */
const Lifecycle = z.object({
  type: z.literal('command_lifecycle'),
  command_uuid: Id,
  state: z.enum(['queued', 'started', 'completed', 'cancelled']),
})
/** Everything that is open in the background now. The last one is the truth, whatever the other records of a task say. */
const BackgroundTasks = z.object({
  type: z.literal('system'),
  subtype: z.literal('background_tasks_changed'),
  tasks: z.array(z.object({ task_id: Id, task_type: z.string().optional() }).loose()),
})
/** The program asks its host something; `can_use_tool` is the one Score answers. */
const HostRequest = z.object({
  type: z.literal('control_request'),
  request_id: Id,
  request: z.object({ subtype: z.string().min(1) }).loose(),
})
const HostCancel = z.object({ type: z.literal('control_cancel_request'), request_id: Id })
const HostReply = z.object({
  type: z.literal('control_response'),
  response: z.object({ subtype: z.enum(['success', 'error']), request_id: Id }).loose(),
})

export const HostRecord = z.union([
  StateChanged,
  Lifecycle,
  HostRequest,
  HostCancel,
  HostReply,
  BackgroundTasks,
])
export type HostRecord = z.infer<typeof HostRecord>

export const ToolQuestion = z.object({
  subtype: z.literal('can_use_tool'),
  tool_name: z.string().min(1),
  input: z.record(z.string(), z.unknown()),
  tool_use_id: Id,
  decision_reason: z.string().nullish(),
  decision_reason_type: z.string().nullish(),
  decision_reason_hook_source: z.string().nullish(),
  /** A hook asked too, though the reason names something else. */
  hook_asked: z.boolean().nullish(),
  /** One of its own agents asks; the number of its task. */
  agent_id: Id.nullish(),
})

/** The turn of the program that only shortens its conversation has no words of its own. */
export const Compacted = z.object({
  type: z.literal('user'),
  isReplay: z.literal(true),
  local_command_run: z.object({ command: z.literal('compact') }).loose(),
})
/** A message of the host, told back once it is read. */
export const Replay = z.object({ type: z.literal('user'), isReplay: z.literal(true) }).loose()
