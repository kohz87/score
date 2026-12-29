import { z } from 'zod'
import { onlySays } from './unknown-record.ts'

const Envelope = z.object({ type: z.string() }).loose()
const ThreadStarted = z.object({ type: z.literal('thread.started'), thread_id: z.string().min(1) })
const TurnCompleted = z.object({
  type: z.literal('turn.completed'),
  usage: z
    .object({
      input_tokens: z.number().finite().nonnegative().optional(),
      cached_input_tokens: z.number().finite().nonnegative().optional(),
      output_tokens: z.number().finite().nonnegative().optional(),
    })
    .loose()
    .optional(),
})
const TurnFailed = z.object({
  type: z.literal('turn.failed'),
  error: z.object({ message: z.string() }).partial().optional(),
})
const ItemEvent = z.object({
  type: z.enum(['item.started', 'item.updated', 'item.completed']),
  item: z.object({ id: z.string().min(1), type: z.string() }).loose(),
})
const CommandItem = z.object({
  command: z.string(),
  aggregated_output: z.string().optional(),
  exit_code: z.number().int().nullish(),
  status: z.string().optional(),
})
const MessageItem = z.object({ text: z.string() })
const FileItem = z.object({
  changes: z.array(
    z.object({ path: z.string().min(1), kind: z.enum(['add', 'delete', 'update']) }),
  ),
  status: z.string().optional(),
})
const McpItem = z.object({
  server: z.string().optional(),
  tool: z.string(),
  status: z.string().optional(),
})
const SearchItem = z.object({ query: z.string() })
/** What Codex does with its own sub-agents: start one, write to it, wait, close it (0.170.0, recorded 2026-12-29). */
const CollabItem = z.object({
  tool: z.string().min(1),
  status: z.string().optional(),
  agents_states: z.unknown().optional(),
})
const AgentStates = z.record(z.string(), z.object({ status: z.string() }))
const AGENT_GOES_ON = new Set(['pending_init', 'running', 'completed', 'shutdown'])
/** The call worked, and no agent it tells of ended badly. A state that Score doesn't know is never shown as good. */
const collabWorked = ({ status = 'completed', agents_states }: z.infer<typeof CollabItem>) => {
  const states = AgentStates.safeParse(agents_states ?? {})
  return (
    status === 'completed' &&
    states.success &&
    Object.values(states.data).every((agent) => AGENT_GOES_ON.has(agent.status))
  )
}
/**
 * An item of the type `error` is no failure: Codex documents it as "a non-fatal error surfaced as an item", such as a setting
 * that is out of date or another model than the one asked for (0.170.0, recorded 2026-12-29). A failure is the *record*
 * `error` or `turn.failed`. It comes once, complete, and
 * has nothing but fields that say something.
 */
const NoticeItem = z
  .object({ id: z.string(), type: z.literal('error'), message: z.string() })
  .loose()
  .refine((item) => onlySays(item))

// Records Score knows it can ignore, named explicitly (FW #5): a notice that carries no turn content. Any other record that
// isn't understood is loss for the whole attempt, because it could have been the one that mattered. An *item* of an unknown
// type is judged by what it may hide (decision 255, `codex-unknown.ts`).
const IGNORABLE_RECORDS = new Set(['turn.started'])
// The one `error` record that is only a notice: Codex telling the person it is retrying a dropped stream. It must be
// exactly this shape, short, and arrive before the turn ended (FV #3); any other error record reports a failure.
const ErrorNotice = z.object({ type: z.literal('error'), message: z.string().max(300) }).strict()
const IGNORABLE_ITEMS = new Set(['todo_list'])

export {
  CollabItem,
  collabWorked,
  CommandItem,
  Envelope,
  ErrorNotice,
  FileItem,
  IGNORABLE_ITEMS,
  IGNORABLE_RECORDS,
  ItemEvent,
  McpItem,
  MessageItem,
  NoticeItem,
  SearchItem,
  ThreadStarted,
  TurnCompleted,
  TurnFailed,
}
