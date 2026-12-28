import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LongWork } from '../../packages/contract/src/long-work.ts'
import type {
  AskAnswer,
  AskedQuestion,
} from '../../apps/server/src/runtimes/coding/asks/ask-session.ts'
import { claudeDriver } from '../../apps/server/src/runtimes/coding/claude.ts'
import type { CliLocator } from '../../apps/server/src/runtimes/coding/cli.ts'
import { claudeLong } from '../../apps/server/src/runtimes/coding/long-work/claude-long.ts'
import { ClaudeHost } from '../../apps/server/src/runtimes/coding/long-work/host.ts'
import { OwnAgents } from '../../apps/server/src/runtimes/coding/long-work/own-agents.ts'
import { BackgroundPlaces } from '../../apps/server/src/runtimes/coding/long-work/slots.ts'
import { WorkState } from '../../apps/server/src/runtimes/coding/long-work/work-state.ts'
import type { Programs } from './programs.ts'
import { at, wordAt } from './records.ts'
import type { SessionRecords } from './project.ts'

// One long turn of the program, started and read by the same code as in Score, only without its database and units.

export interface TurnControl {
  host: ClaudeHost
  /** What Score knows of the turn. */
  work: WorkState
  /** Everything of the program, as when the computer kills it. */
  kill(): void
}
export interface TurnOptions {
  prompt: string
  /** Of an earlier turn. */
  resume?: string | null
  /** The commands the person says yes to, word for word. No to everything else. */
  allows?: readonly string[]
  /** After each record. */
  during?: (record: unknown, control: TurnControl) => void
  /** The check of commands in the background can't work. */
  breakPlaces?: boolean
}
export interface Turn {
  records: unknown[]
  answer: string
  results: number
  asked: AskedQuestion[]
  work: LongWork
  /** What Score would say that is missing of the answer. */
  lost: string | null
  exitCode: number | null
  sessionId: string | null
  /** It didn't end in time and was ended. */
  late: boolean
  /** Programs that were left when it had ended. */
  left: number
  tookMs: number
}

export interface TurnPlace {
  locator: CliLocator
  model: string
  root: string
  folder: string
  limitMs: number
  programs: Programs
  records: SessionRecords
  budget: ModelTurns
}

/** What a program starts is seen while its parent still runs. */
const LOOK_EVERY_MS = 250
/** The most one start of the program may take of them. */
const PER_START = 15
export class NoTurnsLeft extends Error {}

/** After these the program asks the model again. */
const goesOn = (record: unknown) =>
  at(record, 'type') === 'user' || at(record, 'subtype') === 'init'

/** How often the model may be asked, by all starts of the program together, its own agents counted. */
export class ModelTurns {
  used = 0
  private ids = new Set<string>()
  private before = 0

  constructor(readonly most: number) {}

  /** For one more start. */
  begin(): number {
    if (this.used >= this.most) throw new NoTurnsLeft()
    this.ids = new Set()
    this.before = this.used
    return Math.min(PER_START, this.most - this.used)
  }

  /** False: they are used up, and the program would go on. */
  record(record: unknown): boolean {
    const full = this.used >= this.most
    const type = at(record, 'type')
    // One message comes in several records, with one id.
    const id = wordAt(record, 'message', 'id') ?? `${this.ids.size}`
    const isNew = type === 'assistant' && !this.ids.has(id)
    if (isNew) {
      this.ids.add(id)
      this.used += 1
    }
    const said = type === 'result' ? at(record, 'num_turns') : null
    if (typeof said === 'number') this.used = Math.max(this.used, this.before + said)
    return !(full && (isNew || goesOn(record)))
  }
}

export async function playTurn(
  { locator, model, root, folder, limitMs, programs, records: kept, budget }: TurnPlace,
  options: TurnOptions,
): Promise<Turn> {
  const command = locator.nativeCommand(claudeDriver)
  if (!command.ok) throw new Error(command.message)
  const most = budget.begin()
  const own = mkdtempSync(join(root, 'turn-'))
  const places = new BackgroundPlaces(join(own, 'places'))
  const settingsPath = join(own, 'settings.json')
  writeFileSync(settingsPath, claudeLong.settings([], [], places.hook()), { mode: 0o600 })
  const note = join(own, 'note.md')
  writeFileSync(note, claudeLong.note(true), { mode: 0o600 })
  if (options.breakPlaces) places.close()

  const records: unknown[] = []
  const asked: AskedQuestion[] = []
  const work = new WorkState('check')
  const agents = new OwnAgents(folder)
  const turn = { answer: '', results: 0, sessionId: null as string | null, late: false }
  let full = false
  const host = new ClaudeHost({
    sender: (id) => agents.of(id),
    asker: (question): Promise<AskAnswer> => {
      asked.push(question)
      const command = wordAt(question.input, 'command')
      const yes =
        question.tool === 'Bash' &&
        command !== null &&
        (options.allows ?? []).includes(command.trim())
      return Promise.resolve(
        yes ? { behavior: 'allow' } : { behavior: 'deny', message: 'The person said no.' },
      )
    },
  })
  let child: ChildProcess | null = null
  const control: TurnControl = {
    ...{ host, work },
    kill: () => {
      // By now it may have ended by itself.
      if (child?.exitCode === null) child.kill('SIGKILL')
    },
  }
  const parser = claudeLong.createParser(
    { cwd: folder },
    {
      record: (record) => {
        records.push(record)
        if (!budget.record(record)) {
          full = true
          programs.end()
          return
        }
        if (at(record, 'subtype') === 'task_started') kept.copy(wordAt(record, 'task_id') ?? '')
        places.record(record)
        agents.record(record)
        work.record(record, new Date().toISOString())
        host.record(record)
        options.during?.(record, control)
      },
      result: () => {
        turn.results += 1
        host.result()
      },
    },
  )
  const take = (events: ReturnType<typeof parser.parse>) => {
    for (const event of events) {
      if (event.kind === 'session') turn.sessionId = event.sessionId
      if (event.kind === 'result') turn.answer = event.text ?? ''
    }
  }
  const args = [
    ...claudeDriver.buildArgs({
      ...{
        workspace: folder,
        permission: 'workspace-write',
        model,
        sessionId: options.resume ?? null,
      },
      ...{ settingsPath, denyPaths: [], denyFiles: [], instructionsFile: note },
      denyWrites: { folders: [], settings: [join(homedir(), '.claude')] },
      long: { asks: true },
    }),
    ...['--max-turns', String(most)],
  ]
  const began = Date.now()
  let watch: NodeJS.Timeout | undefined
  let limit: NodeJS.Timeout | undefined
  try {
    const { exitCode } = await new Promise<{ exitCode: number | null }>((resolve, reject) => {
      const running = spawn(command.file, [...command.args, ...args], {
        ...{ cwd: folder, detached: true, stdio: ['pipe', 'pipe', 'ignore'] },
        env: { ...locator.childEnv(), ...claudeLong.env, ...programs.env },
      })
      child = running
      if (running.pid) programs.started(running.pid)
      watch = setInterval(() => programs.running(), LOOK_EVERY_MS)
      const { stdin, stdout } = running
      limit = setTimeout(() => {
        turn.late = true
        programs.end()
      }, limitMs)
      let rest = ''
      stdout.setEncoding('utf8').on('data', (piece: string) => {
        const lines = (rest + piece).split('\n')
        rest = lines.pop() ?? ''
        try {
          for (const line of lines) if (line.trim()) take(parser.parse(line))
        } catch (error) {
          // Nobody else would catch it here, and the whole check would end without clearing away.
          reject(error as Error)
        }
      })
      stdin.on('error', () => undefined)
      running.on('error', reject)
      // Not "exit": what it wrote last must have been read. What it started may hold its output, so not for ever.
      running.on('exit', (code) => {
        const done = () => {
          clearTimeout(limit)
          resolve({ exitCode: code })
        }
        running.on('close', done)
        setTimeout(done, 1_000)
      })
      stdin.write(host.first(options.prompt))
      host.attach({
        write: (text) => stdin.writable && (stdin.write(text), true),
        end: () => stdin.end(),
      })
    })
    if (full) throw new NoTurnsLeft()
    take(parser.finish?.() ?? [])
    const tookMs = Date.now() - began
    await new Promise((resolve) => setTimeout(resolve, 500))
    return {
      ...{ ...turn, records, asked, exitCode, tookMs, left: programs.running().length },
      ...{ work: work.value(new Date().toISOString()), lost: parser.lossReason?.() ?? null },
    }
  } finally {
    clearInterval(watch)
    clearTimeout(limit)
    host.end()
    programs.end()
    chmodSync(own, 0o700)
    rmSync(own, { recursive: true, force: true })
  }
}
