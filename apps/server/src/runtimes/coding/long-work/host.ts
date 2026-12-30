import { randomUUID } from 'node:crypto'
import {
  MAX_OPEN_QUESTIONS,
  TOO_MANY,
  UNCHECKED,
  type Asker,
  type AskAnswer,
  type Sender,
} from '../asks/ask-session.ts'
import type { ProgramInput } from '../coding-socket-types.ts'
import { each } from './each.ts'
import { rememberId } from '../note.ts'
import { HostRecord, ToolQuestion } from './records.ts'

// Score's side of a Claude Code whose input stays open (LW-2): it says what the person writes, answers what the program asks,
// and closes the input once nothing is left to do. Then the program ends by itself, and its answer is read to the end.

/**
 * Between the end of a command and the turn that tells of it everything looks over for some milliseconds (LW-1 saw 5). So it
 * has to look so for this long.
 */
export const SETTLE_MS = 1_000
/**
 * The program says at once that it has a message, also in the middle of a step. One it says nothing of for this long is held by
 * nobody: the turn doesn't wait for it, and the person's next turn answers it.
 */
export const HELD_MS = 30_000

/** So long the program may take to answer a wish to end one task. */
export const STOP_ANSWER_MS = 10_000
/** `gone`: nothing of that name is open. `refused`, `silent`: the program said no, or nothing. */
export type TaskStop = 'stopped' | 'gone' | 'refused' | 'silent'

interface Said {
  /** Told once the program has read it. Never for one that it has not. */
  read?: () => void
  state: 'sent' | 'read' | 'done'
  /** The program said that it has it. */
  held: boolean
  lost?: NodeJS.Timeout | 'lost'
}

export interface HostOptions {
  asker: Asker | null
  /** Which of the program's own agents asks, and where it works; null: that can't be told. */
  sender?: ((agentId: string) => Sender | null) | undefined
  onError?: ((error: unknown) => void) | undefined
  /** The input is closed: what comes now is for the next turn. */
  onClosed?: (() => void) | undefined
}

const UNKNOWN_SENDER =
  'Score can’t tell in which folder this would run, so it wasn’t allowed. Leave it to the agent that started you.'
const line = (value: unknown) => `${JSON.stringify(value)}\n`
const userLine = (id: string, text: string) =>
  line({
    ...{ type: 'user', message: { role: 'user', content: text } },
    ...{ parent_tool_use_id: null, uuid: id },
  })

export class ClaudeHost {
  private input: ProgramInput | null = null
  private closed = false
  private stopping = false
  private state: 'running' | 'requires_action' | 'idle' | null = null
  private readonly messages = new Map<string, Said>()
  private tasks: string[] = []
  private results = 0
  private readonly questions = new Map<string, AbortController>()
  /** One answer for one question, also when it comes twice. */
  private readonly seen = new Set<string>()
  private cards = false
  /** Who waits for the program's answer to a wish of Score, by the number of the wish. */
  private readonly wishes = new Map<string, (said: TaskStop) => void>()
  private settle: NodeJS.Timeout | undefined

  constructor(private readonly options: HostOptions) {}

  /** The first line: what the turn is about. It goes in as the program starts. */
  first(text: string): string {
    const id = randomUUID()
    this.messages.set(id, { state: 'sent', held: false })
    return userLine(id, text)
  }

  attach(input: ProgramInput): void {
    this.input = input
    if (this.stopping) this.endOpen()
  }

  get open(): boolean {
    return this.input !== null && !this.closed && !this.stopping
  }

  /** False: it is too late for this turn, or too early. `read` is called at most once. */
  say(text: string, read?: () => void): boolean {
    if (!this.open) return false
    const id = randomUUID()
    const message: Said = { state: 'sent', held: false, ...(read ? { read } : {}) }
    this.messages.set(id, message)
    if (!this.write(userLine(id, text))) {
      this.messages.delete(id)
      return false
    }
    // Its word may have come already.
    if (!message.held)
      message.lost = setTimeout(() => {
        message.lost = 'lost'
        this.look()
      }, HELD_MS)
    this.look()
    return true
  }

  /** Cards are open that the program doesn't wait at: their answers are for it, so it isn't over. */
  cardsOpen(open: boolean): void {
    this.cards = open
    this.look()
  }

  /** Ends what runs in the background, and nothing else: the program goes on and hears of it. */
  stopTasks(tasks: readonly string[] = this.tasks): void {
    for (const task of tasks) this.control({ subtype: 'stop_task', task_id: task })
  }

  /** Ends one of them, and says what the program made of it. */
  stopTask(task: string): Promise<TaskStop> {
    if (this.closed || !this.input || !this.tasks.includes(task)) return Promise.resolve('gone')
    const id = randomUUID()
    return new Promise((resolve) => {
      const late = setTimeout(() => done('silent'), STOP_ANSWER_MS)
      const done = (said: TaskStop) => {
        clearTimeout(late)
        this.wishes.delete(id)
        resolve(said)
      }
      this.wishes.set(id, done)
      this.control({ subtype: 'stop_task', task_id: task }, id)
    })
  }

  /** Asks the program to stop everything it has open. Who asks this ends it a moment later in any case. */
  stop(): void {
    if (this.stopping) return
    this.stopping = true
    for (const asked of this.questions.values()) asked.abort()
    if (this.input) this.endOpen()
  }

  /** The program has ended. */
  end(): void {
    this.closed = true
    clearTimeout(this.settle)
    for (const { lost } of this.messages.values()) if (lost !== 'lost') clearTimeout(lost)
    for (const asked of this.questions.values()) asked.abort()
    this.questions.clear()
    // With the program everything of it has ended.
    for (const done of this.wishes.values()) done('stopped')
  }

  result(): void {
    this.results += 1
    this.look()
  }

  record(value: unknown): void {
    const { data } = HostRecord.safeParse(value)
    if (!data) return
    if (data.type === 'command_lifecycle') this.lifecycle(data.command_uuid, data.state)
    else if (data.type === 'control_request') this.asked(data.request_id, data.request)
    else if (data.type === 'control_cancel_request') {
      this.questions.get(data.request_id)?.abort()
      this.questions.delete(data.request_id)
    } else if (data.type === 'control_response') {
      const { request_id: id, subtype } = data.response
      this.wishes.get(id)?.(subtype === 'success' ? 'stopped' : 'refused')
    } else if (data.type === 'system')
      if (data.subtype === 'session_state_changed') this.state = data.state
      else this.tasks = data.tasks.map((task) => task.task_id)
    this.look()
  }

  /** False: it didn't go in. */
  private write(text: string): boolean {
    let went = false
    each(this.options.onError, () => (went = this.input?.write(text) ?? false))
    return went
  }

  private endOpen(): void {
    // Each task by its own name: an interrupt only ends what runs in front.
    this.stopTasks()
    this.control({ subtype: 'interrupt' })
  }

  private control(request: object, id: string = randomUUID()): void {
    if (!this.closed) this.write(line({ type: 'control_request', request_id: id, request }))
  }

  private lifecycle(id: string, state: 'queued' | 'started' | 'completed' | 'cancelled'): void {
    const message = this.messages.get(id)
    if (!message || message.state === 'done') return
    message.held = true
    if (message.lost !== 'lost') clearTimeout(message.lost)
    delete message.lost
    if (state === 'queued') return
    // Cancelled before it was read: it stays with the person's next turn.
    if (message.state === 'sent' && state !== 'cancelled')
      each(this.options.onError, () => message.read?.())
    message.state = state === 'started' ? 'read' : 'done'
    if (message.state === 'done') delete message.read
  }

  private asked(id: string, request: { subtype: string }): void {
    if (this.seen.has(id)) return
    rememberId(this.seen, id)
    if (request.subtype !== 'can_use_tool')
      return this.reply({ subtype: 'error', request_id: id, error: 'Score doesn’t answer this' })
    const { data } = ToolQuestion.safeParse(request)
    const { asker } = this.options
    const deny = (message: string) => this.answer(id, { behavior: 'deny', message }, {})
    if (!data || !asker || this.stopping) return deny(UNCHECKED)
    if (this.questions.size >= MAX_OPEN_QUESTIONS) return deny(TOO_MANY)
    let from: Sender | null | undefined
    const { agent_id: agent } = data
    if (agent != null) {
      from = null
      each(this.options.onError, () => (from = this.options.sender?.(agent) ?? null))
    }
    if (from === null) return deny(UNKNOWN_SENDER)
    const ended = new AbortController()
    this.questions.set(id, ended)
    const { tool_name: tool, tool_use_id: toolUseId, input } = data
    const kind = data.decision_reason_type ?? 'unknown'
    const hookAsked = data.hook_asked === true
    const why = {
      // An ordinary question that a hook asks about as well isn't one (AB-12).
      ...(hookAsked && kind === 'other'
        ? { kind: 'hook', words: null }
        : { kind, words: data.decision_reason ?? null }),
      ...(hookAsked ? { hookAsked } : {}),
      // Named only when a single check asks (tried with 2.1.358).
      ...(data.decision_reason_hook_source ? { alone: true } : {}),
    }
    const question = { tool, toolUseId, input, why, ...(from ? { from } : {}) }
    void (async () => asker(question, ended.signal))()
      .catch((error: unknown): AskAnswer => {
        this.options.onError?.(error)
        return { behavior: 'deny', message: UNCHECKED }
      })
      .then((answer) => {
        // Taken back meanwhile: nobody waits for it.
        if (this.questions.delete(id)) this.answer(id, answer, input)
        this.look()
      })
      .catch((error: unknown) => this.options.onError?.(error))
  }

  private answer(id: string, answer: AskAnswer, input: object): void {
    const response =
      answer.behavior === 'allow'
        ? { behavior: 'allow', updatedInput: answer.input ?? input }
        : answer
    this.reply({ subtype: 'success', request_id: id, response })
  }

  private reply(response: object): void {
    if (!this.closed) this.write(line({ type: 'control_response', response }))
  }

  private get over(): boolean {
    if (this.input === null) return false
    if (this.stopping) return this.state === 'idle' && this.tasks.length === 0
    if (this.results === 0 || this.questions.size > 0 || this.cards) return false
    // A program that says nothing of its state would be waited for without end: then the first result counts, as ever.
    if (this.state === null) return true
    return (
      this.state === 'idle' &&
      this.tasks.length === 0 &&
      [...this.messages.values()].every(
        (message) => message.state === 'done' || message.lost === 'lost',
      )
    )
  }

  private look(): void {
    if (this.closed || !this.over) {
      clearTimeout(this.settle)
      this.settle = undefined
      return
    }
    this.settle ??= setTimeout(
      () => {
        if (this.closed || !this.over) return
        this.closed = true
        each(
          this.options.onError,
          () => this.input?.end(),
          () => this.options.onClosed?.(),
        )
      },
      this.stopping ? 0 : SETTLE_MS,
    )
  }
}
