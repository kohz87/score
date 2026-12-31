import {
  LONG_WORK_MOST,
  type LongWork,
  type LongWorkAgent,
  type LongWorkCommand,
  type LongWorkEnd,
  type LongWorkOutput,
  type LongWorkStep,
} from '@score/contract'
import { z } from 'zod'
import { plainLine } from '../../../plain-line.ts'
import { plainOutput } from '../../score/sandbox/clean-pieces.ts'
import { preview } from '../claude-helpers.ts'
import { lastOf, plainWords } from './last-of.ts'
import { HostRecord } from './records.ts'

// What a long turn does now (LW-2), read from Claude Code's own records. It only looks: a record it can't read changes nothing
// here, and whether one is loss is for the parser to say.

const TEXT_BYTES = 480
const line = (text: string) => plainLine(text, TEXT_BYTES)
/** The same for what goes through JSON, where a colour code would be written out. */
const plainInput = (input: unknown): unknown =>
  JSON.parse(
    JSON.stringify(input ?? null, (_key, value: unknown) =>
      typeof value === 'string' ? plainOutput(value) : value,
    ),
  )

const Id = z.string().min(1).max(200)
const Count = z.number().finite().nonnegative().transform(Math.round)
const Task = z.object({ type: z.literal('system'), task_id: Id })
const Started = Task.extend({
  subtype: z.literal('task_started'),
  task_type: z.enum(['local_bash', 'local_agent']),
  is_backgrounded: z.boolean().optional(),
  tool_use_id: Id.optional(),
  description: z.string(),
  subagent_type: z.string().optional(),
})
const Progress = Task.extend({
  subtype: z.literal('task_progress'),
  description: z.string(),
  usage: z.object({ total_tokens: Count, tool_uses: Count }),
})
const Updated = Task.extend({
  subtype: z.literal('task_updated'),
  patch: z.object({ status: z.string() }),
})
const Notified = Task.extend({
  subtype: z.literal('task_notification'),
  status: z.string(),
  summary: z.string().optional(),
  output_file: z.string().optional(),
})
const Assistant = z.object({
  type: z.literal('assistant'),
  parent_tool_use_id: z.string().nullish(),
  message: z.object({ content: z.array(z.object({ type: z.string() }).loose()) }),
})
const Use = z.object({ type: z.literal('tool_use'), id: Id, name: z.string(), input: z.unknown() })
const Background = z.object({ command: z.string(), run_in_background: z.literal(true) })
const Answer = z.object({ type: z.literal('user'), tool_use_result: z.unknown() })
const StepMade = z.object({ task: z.object({ id: Id, subject: z.string() }) })
const StepMoved = z.object({
  success: z.literal(true),
  taskId: Id,
  statusChange: z.object({ to: z.string() }),
})
const WentBehind = z.object({ backgroundTaskId: Id, backgroundOutputPath: z.string() })

// Maps, as the words are the program's: `constructor` is none of these.
const ENDS = new Map<string, LongWorkEnd | null>([
  ...([
    ['completed', 'done'],
    ['failed', 'failed'],
    ['killed', 'stopped'],
  ] as const),
  ...([
    ['stopped', 'stopped'],
    ['running', null],
    ['pending', null],
  ] as const),
])
const endOf = (status: string): LongWorkEnd | null => {
  const end = ENDS.get(status)
  return end === undefined ? 'failed' : end
}
const STEP = new Map<string, LongWorkStep['state']>([
  ...([
    ['pending', 'to_do'],
    ['in_progress', 'doing'],
    ['completed', 'done'],
  ] as const),
])

/** The newest so many, and how many were left out. Of what is over the oldest goes first. */
function newest<T>(all: T[], most: number): [T[], number] {
  return [all.slice(-most), Math.max(0, all.length - most)]
}
/** Lines of what an own agent did. */
const DID_KEPT = 200
interface Early {
  end: LongWorkEnd
  at: string
  exitCode: number | null
}
/** Remembered beyond what is shown, so that a late record still finds its line. */
const KEPT = 500
function put<T>(map: Map<string, T>, id: string, value: T): void {
  map.set(id, value)
  if (map.size > KEPT) map.delete(map.keys().next().value as string)
}
/** What matters least first: what is over, then what failed, and what runs last. */
const WORTH = { done: 0, stopped: 0, failed: 1, running: 2 } as const
/** The same for what has an end: what runs or failed isn't what is forgotten. Says which one was. */
function keep<T extends { state: LongWorkEnd }>(map: Map<string, T>, id: string, value: T) {
  map.set(id, value)
  if (map.size <= KEPT) return null
  const all = [...map].filter(([one]) => one !== id)
  const gone = [0, 1, 2].flatMap((worth) => all.filter(([, one]) => WORTH[one.state] === worth))[0]!
  map.delete(gone[0])
  return gone[0]
}

export class WorkState {
  private readonly steps = new Map<string, LongWorkStep>()
  private readonly commands = new Map<string, LongWorkCommand>()
  private readonly agents = new Map<string, LongWorkAgent>()
  /** The whole words of a command, by its call: a task only has a description. */
  private readonly words = new Map<string, string>()
  private readonly files = new Map<string, string>()
  /** What each own agent did, a line for each step, and its answer. */
  private readonly did = new Map<string, string[]>()
  /** Ends that were told before their beginning. */
  private readonly early = new Map<string, Early>()
  /** Who waits for the person, and at how many questions. */
  private readonly asking = new Map<string, number>()
  private listed: string[] = []
  private session: 'running' | 'requires_action' | 'idle' = 'running'
  private now: string | null = null
  private over = false

  constructor(
    private readonly runId: string,
    /** One is over: what it wrote can be kept now. Without a file it is an own agent. */
    private readonly onOver: (id: string, file: string | null) => void = () => undefined,
  ) {}

  /** The end of what an own agent did; null: there is no such agent. */
  agentOutput(id: string): LongWorkOutput | null {
    const lines = this.did.get(id)
    return lines ? lastOf(lines.join('\n'), lines.length >= DID_KEPT) : null
  }
  /** The program names it as open in the background: only such a one it can end alone. */
  canStop(id: string): boolean {
    return !this.over && this.listed.includes(id)
  }

  /** An own agent begins or ends to wait for the person's yes. Whether that changed what is shown. */
  asks(id: string, waits: boolean): boolean {
    const before = this.asking.get(id) ?? 0
    const now = Math.max(0, before + (waits ? 1 : -1))
    if (now > 0) this.asking.set(id, now)
    else this.asking.delete(id)
    return now > 0 !== before > 0 && this.agents.get(id)?.state === 'running'
  }

  /** Where the program says a command of this turn writes to. */
  fileOf(commandId: string): string | null {
    return this.files.get(commandId) ?? null
  }

  /** Whether something changed. */
  record(value: unknown, at: string): boolean {
    if (this.over) return false
    const host = HostRecord.safeParse(value).data
    if (host?.type === 'system') {
      if (host.subtype === 'session_state_changed') {
        const before = this.session
        this.session = host.state
        return before !== host.state
      }
      return this.list(host.tasks, at)
    }
    if (host) return false
    const said = Assistant.safeParse(value).data
    if (said) return this.said(said)
    const answer = Answer.safeParse(value).data
    if (answer) return this.answered(answer.tool_use_result)
    return this.task(value, at)
  }

  /** The turn is over: what was open was stopped with it. */
  /** `isWell`: the turn ended well. Then an own agent that never told its end counts as done, as on its card (`endSubagentsOfRun`). */
  end(at: string, isWell = false): void {
    this.over = true
    for (const id of [...this.commands.keys()]) this.finish(id, 'stopped', at, null)
    for (const id of [...this.agents.keys()]) this.finish(id, isWell ? 'done' : 'stopped', at, null)
  }

  value(at: string): LongWork {
    const [steps, stepsLeft] = newest([...this.steps.values()], LONG_WORK_MOST.steps)
    const [commands, commandsLeft] = newest(shown(this.commands), LONG_WORK_MOST.commands)
    const [some, agentsLeft] = newest(shown(this.agents), LONG_WORK_MOST.agents)
    const agents = some.map((one) =>
      one.state === 'running' && this.asking.has(one.id) ? { ...one, asks: true } : one,
    )
    const sent = new Set([...commands, ...agents].map((one) => one.id))
    const failedLeft = [...this.commands.values(), ...this.agents.values()]
      .filter((one) => one.state === 'failed' && !sent.has(one.id))
      .map((one) => one.id)
    const state = this.over
      ? 'ended'
      : ({ running: 'working', requires_action: 'asking', idle: 'waiting' } as const)[this.session]
    return {
      ...{ runId: this.runId, state, now: state === 'working' ? this.now : null },
      ...{ steps, stepsLeft, commands, commandsLeft, agents, agentsLeft, updatedAt: at },
      ...(failedLeft.length > 0 ? { failedLeft } : {}),
    }
  }

  private said({ message, parent_tool_use_id: parent }: z.infer<typeof Assistant>): boolean {
    let changed = false
    for (const block of message.content) {
      const use = Use.safeParse(block).data
      if (!use) continue
      const background = Background.safeParse(use.input).data
      if (background) put(this.words, use.id, background.command)
      // What its own agents do stands with them.
      if (parent) continue
      const about = preview(use.name, plainInput(use.input))
      this.now = line(about === '' ? use.name : `${use.name}: ${about}`)
      changed = true
    }
    return changed
  }

  private answered(result: unknown): boolean {
    const made = StepMade.safeParse(result).data
    if (made) {
      const { id, subject } = made.task
      put(this.steps, id, { id, text: line(subject), state: 'to_do' })
      return true
    }
    const moved = StepMoved.safeParse(result).data
    const step = moved && this.steps.get(moved.taskId)
    if (moved && step) {
      const state = STEP.get(moved.statusChange.to)
      if (state) this.steps.set(step.id, { ...step, state })
      // Taken off the list by the program.
      else if (moved.statusChange.to === 'deleted') this.steps.delete(step.id)
      return true
    }
    const behind = WentBehind.safeParse(result).data
    if (behind) put(this.files, behind.backgroundTaskId, behind.backgroundOutputPath)
    return false
  }

  private list(tasks: { task_id: string; [key: string]: unknown }[], at: string): boolean {
    const ids = tasks.map((task) => task.task_id)
    for (const task of tasks) {
      const { task_id: id, description } = task
      const text = typeof description === 'string' ? description : ''
      if (task['task_type'] === 'local_bash' && !this.commands.has(id)) this.command(id, text, at)
    }
    // Gone from the list without a word of how it ended.
    for (const id of this.listed) if (!ids.includes(id)) this.finish(id, 'stopped', at, null)
    this.listed = ids
    return true
  }

  private command(id: string, text: string, startedAt: string): void {
    const gone = keep(this.commands, id, {
      ...{ id, text: line(text), state: 'running', exitCode: null, startedAt, endedAt: null },
    })
    if (gone) this.files.delete(gone)
    this.endedEarly(id)
  }
  /** An own agent that was given more to do begins once more by the same id. A list alone may be late: an end stays an end. */
  private startedAgain(id: string, at: string): void {
    const agent = this.agents.get(id)
    if (!agent || agent.state === 'running') return
    this.agents.delete(id)
    this.agents.set(id, { ...agent, state: 'running', startedAt: at, endedAt: null })
  }
  private endedEarly(id: string): void {
    const early = this.early.get(id)
    if (early) this.finish(id, early.end, early.at, early.exitCode, true)
  }
  private note(id: string, text: string): void {
    const lines = this.did.get(id)
    if (!lines || text === '') return
    lines.push(text)
    if (lines.length > DID_KEPT) lines.shift()
  }

  private task(value: unknown, at: string): boolean {
    const started = Started.safeParse(value).data
    if (started) {
      const { task_id: id, tool_use_id: call, description } = started
      if (started.task_type === 'local_bash') {
        // One that runs in front is a step of the agent like every other.
        if (started.is_backgrounded !== true) return false
        const known = this.commands.get(id)
        const text = (call && this.words.get(call)) ?? description
        if (known) this.commands.set(id, { ...known, text: line(text) })
        else this.command(id, text, at)
      } else if (!this.agents.has(id)) {
        this.did.set(id, [])
        const gone = keep(this.agents, id, {
          ...{ id, name: line(description), kind: null, state: 'running' },
          ...(started.subagent_type ? { kind: line(started.subagent_type) } : {}),
          ...{ doing: null, tokens: null, calls: null, startedAt: at, endedAt: null },
        })
        if (gone) this.did.delete(gone)
        this.endedEarly(id)
      } else this.startedAgain(id, at)
      return true
    }
    const progress = Progress.safeParse(value).data
    const agent = progress && this.agents.get(progress.task_id)
    if (progress && agent) {
      const { total_tokens: tokens, tool_uses: calls } = progress.usage
      const step = line(progress.description)
      const doing = agent.state === 'running' ? step : agent.doing
      if (calls !== agent.calls || step !== agent.doing) this.note(agent.id, step)
      this.agents.set(agent.id, { ...agent, doing, tokens, calls })
      return true
    }
    const updated = Updated.safeParse(value).data
    if (updated) return this.finish(updated.task_id, endOf(updated.patch.status), at, null)
    const told = Notified.safeParse(value).data
    if (!told) return false
    if (told.output_file) put(this.files, told.task_id, told.output_file)
    if (told.summary) this.note(told.task_id, plainWords(told.summary))
    const code = /\bexit code (-?\d{1,9})\b/.exec(told.summary ?? '')?.[1]
    return this.finish(
      told.task_id,
      endOf(told.status),
      at,
      code === undefined ? null : +code,
      true,
    )
  }

  /** `sure`: the program's own word on how it ended, which goes over a guess. */
  private finish(
    id: string,
    end: LongWorkEnd | null,
    at: string,
    exitCode: number | null,
    sure = false,
  ): boolean {
    if (end === null) return false
    const command = this.commands.get(id)
    if (!command && !this.agents.has(id)) {
      if (sure || !this.early.has(id)) put(this.early, id, { end, at, exitCode })
      return false
    }
    if (command && (command.state === 'running' || sure)) {
      const endedAt = command.endedAt ?? at
      this.commands.set(id, {
        ...{ ...command, state: end, endedAt, exitCode: exitCode ?? command.exitCode },
      })
      const file = this.files.get(id)
      if (file) this.onOver(id, file)
      return true
    }
    const agent = this.agents.get(id)
    if (!agent || (agent.state !== 'running' && !sure)) return false
    this.agents.set(id, { ...agent, state: end, doing: null, endedAt: agent.endedAt ?? at })
    this.onOver(id, null)
    return true
  }
}

/** What runs comes last and what failed before it, so that neither is what is left out for something that is done. */
const shown = <T extends { state: LongWorkEnd }>(map: Map<string, T>): T[] =>
  [...map.values()].sort((a, b) => WORTH[a.state] - WORTH[b.state])
