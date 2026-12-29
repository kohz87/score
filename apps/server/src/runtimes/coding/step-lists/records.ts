import { z } from 'zod'
import { plainLine } from '../../../plain-line.ts'
import type { Said, Step, StepList } from '../../../domain/work-status/step-list.ts'
import type { StepsAs } from '../types.ts'
import { checklistIn } from './checklist.ts'

// The to-do list in what Claude Code and Codex print (decision 260). It only looks, beside the parser: a record that can't be read changes
// nothing here, and what it means for the turn is for the parser to say (decision 255).

const TEXT_BYTES = 300
const NO_WORDS = 'A step without words'
const line = (text: string) => plainLine(text, TEXT_BYTES) || NO_WORDS

const Id = z.union([z.string().min(1).max(200), z.int()]).transform(String)
// Maps, as the words are the program's: `constructor` is none of these.
const STATE = new Map<string, Step['state'] | 'gone'>([
  ['pending', 'to_do'],
  ['in_progress', 'doing'],
  ['inProgress', 'doing'],
  ['completed', 'done'],
  ['deleted', 'gone'],
  ['cancelled', 'gone'],
])
/** Each entry that can be read, in its place. */
const each = <T extends z.ZodType>(schema: T) =>
  z.array(z.unknown()).transform((all) =>
    all.flatMap((one): z.infer<T>[] => {
      const read = schema.safeParse(one)
      return read.success ? [read.data] : []
    }),
  )

// ---------------------------------------------------------------- Claude Code

/** What its own agents do has the call that started them: their lists are theirs. */
const Mine = z.object({ parent_tool_use_id: z.null().optional() })
const Assistant = Mine.extend({
  type: z.literal('assistant'),
  message: z.object({
    content: each(z.object({ type: z.literal('tool_use'), name: z.string(), input: z.unknown() })),
  }),
})
const Answer = Mine.extend({ type: z.literal('user'), tool_use_result: z.unknown() })
const Todos = z.object({ todos: each(z.object({ content: z.string(), status: z.string() })) })
const Named = z.object({ taskId: Id, subject: z.string() })
const Made = z.object({ task: z.object({ id: Id, subject: z.string() }) })
const Moved = z.object({
  success: z.literal(true),
  taskId: Id,
  updatedFields: z.array(z.string()).catch([]),
  statusChange: z.object({ to: z.string() }).optional().catch(undefined),
})
/** New words that a step may get, until the program says that it did. */
const NAMES_KEPT = 500

// ---------------------------------------------------------------- Codex

// Its list comes whole each time. Whether it marks the current step isn't known, so both forms are read.
const Entry = z.object({
  ...{ text: z.string().optional(), step: z.string().optional(), content: z.string().optional() },
  ...{ completed: z.boolean().optional(), status: z.string().optional() },
})
const Listed = z.object({
  type: z.enum(['item.started', 'item.updated', 'item.completed']),
  thread_id: z.string().optional(),
  item: z.object({ id: Id, type: z.literal('todo_list'), items: each(Entry) }),
})
const Thread = z.object({ type: z.literal('thread.started'), thread_id: z.string() })
const Item = z.object({
  type: z.enum(['item.started', 'item.updated', 'item.completed']),
  thread_id: z.string().optional(),
  item: z.object({ type: z.string(), text: z.string().optional() }),
})
/** Only these show that the agent works on: thoughts and notices come before a last answer too. */
const WORK = new Set([
  ...['command_execution', 'file_change', 'mcp_tool_call', 'web_search', 'collab_tool_call'],
])

/** So that not every line is read twice. */
const WORTH: Record<StepsAs, RegExp> = {
  tools: /"TodoWrite"|"TaskUpdate"|"statusChange"|"updatedFields"|"subject"/,
  items: /"todo_list"|"thread\.started"|"agent_message"/,
}

export class StepRecords {
  private readonly names = new Map<string, string>()
  private thread: string | null = null
  private listId: string | null = null
  private readonly oldLists = new Set<string>()
  /** Codex' checklist in a message that may still be its last one. */
  private written: Said[] | null = null
  /** This turn's steps are read from its messages. */
  private isWritten = false

  constructor(
    private readonly as: StepsAs,
    /** Asked for only once there is something to put on it. */
    private readonly list: () => StepList,
  ) {}

  /** One line of the program. Whether its list changed; throws for one that is no JSON. */
  read(text: string, at: string): boolean {
    // Whether it works on after a checklist is told by any item that begins.
    const isWorth = WORTH[this.as].test(text) || (this.written !== null && text.includes('"item.started"')) // prettier-ignore
    if (!isWorth) return false
    const value: unknown = JSON.parse(text)
    return this.as === 'items' ? this.codex(value, at) : this.claude(value, at)
  }

  private claude(value: unknown, at: string): boolean {
    const said = Assistant.safeParse(value).data
    if (said) {
      let changed = false
      for (const { name, input } of said.message.content) {
        const todos = name === 'TodoWrite' ? Todos.safeParse(input).data?.todos : undefined
        if (todos)
          changed = this.list().whole(steps(todos.map(({ content, status }) => ({ text: content, status }))), true, at) || changed // prettier-ignore
        const named = name === 'TaskUpdate' ? Named.safeParse(input).data : undefined
        if (named && this.names.size < NAMES_KEPT) this.names.set(named.taskId, line(named.subject))
      }
      return changed
    }
    const result = Answer.safeParse(value).data?.tool_use_result
    const made = Made.safeParse(result).data
    if (made) return this.list().made(made.task.id, line(made.task.subject), at)
    const moved = Moved.safeParse(result).data
    if (!moved) return false
    const { taskId, updatedFields, statusChange } = moved
    const name = updatedFields.includes('subject') ? (this.names.get(taskId) ?? null) : null
    this.names.delete(taskId)
    const to = statusChange ? (STATE.get(statusChange.to) ?? null) : null
    return (to !== null || name !== null) && this.list().moved(taskId, to, name, at)
  }

  private codex(value: unknown, at: string): boolean {
    const begun = Thread.safeParse(value).data
    if (begun) {
      this.thread ??= begun.thread_id
      // What an attempt wrote that did nothing afterwards goes with it.
      this.written = null
    }
    const said = Item.safeParse(value).data
    // Of an agent that it started itself.
    if (!said || (said.thread_id !== undefined && this.thread !== null && said.thread_id !== this.thread)) return false // prettier-ignore
    const listed = Listed.safeParse(value).data
    // Its own tool for a list, should it have one, is surer than its words.
    if (!listed) return this.listId === null && this.message(said, at)
    const { id, items } = listed.item
    // The last word on a list that another one has replaced.
    if (this.oldLists.has(id)) return false
    if (this.listId !== null && this.listId !== id) this.oldLists.add(this.listId)
    this.listId = id
    const marked = items.some(({ status }) => status !== undefined)
    const all = items.map(({ text, step, content, completed, status }) => ({
      text: text ?? step ?? content ?? '',
      status: status ?? (completed === true ? 'completed' : 'pending'),
    }))
    return this.list().whole(steps(all), marked, at)
  }

  /**
   * A checklist in the agent's words counts once it works on after it, so a last answer never brings one; from then on each of them does,
   * also that of the last answer.
   */
  private message({ type, item }: z.infer<typeof Item>, at: string): boolean {
    if (item.type === 'agent_message' && type === 'item.completed')
      this.written = checklistIn(item.text ?? '') ?? this.written
    else if (type === 'item.started' && WORK.has(item.type))
      this.isWritten ||= this.written !== null
    if (!this.isWritten || this.written === null) return false
    const own = this.written.map(({ text, state }) => ({ text: line(text), state }))
    this.written = null
    const list = this.list()
    list.inAnswer = true
    return list.whole(own, false, at)
  }
}

/** One in a state that Score doesn't know isn't done. */
const steps = (all: readonly { text: string; status: string }[]): Said[] =>
  all.flatMap(({ text, status }) => {
    const state = STATE.get(status) ?? 'to_do'
    return state === 'gone' ? [] : [{ text: line(text), state }]
  })
