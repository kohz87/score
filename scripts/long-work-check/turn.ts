import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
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
import { endPrograms, programsIn } from './project.ts'

// One long turn of the program, started and read by the same code as in Score, only without its database and units.

export interface TurnControl {
  host: ClaudeHost
  /** Everything of the program, as when the computer kills it. */
  kill(): void
}
export interface TurnOptions {
  prompt: string
  /** Of an earlier turn. */
  resume?: string | null
  /** What the person says to a question. Absent: no. */
  answer?: (question: AskedQuestion) => boolean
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
  folder: string
  limitMs: number
}

export async function playTurn(
  { locator, model, folder, limitMs }: TurnPlace,
  options: TurnOptions,
): Promise<Turn> {
  const command = locator.nativeCommand(claudeDriver)
  if (!command.ok) throw new Error(command.message)
  const own = mkdtempSync(join(tmpdir(), 'score-long-check-'))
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
  const host = new ClaudeHost({
    sender: (id) => agents.of(id),
    asker: (question): Promise<AskAnswer> => {
      asked.push(question)
      const yes = options.answer?.(question) ?? false
      return Promise.resolve(
        yes ? { behavior: 'allow' } : { behavior: 'deny', message: 'The person said no.' },
      )
    },
  })
  let child: ChildProcess | null = null
  const control: TurnControl = {
    host,
    kill: () => {
      if (child?.pid) process.kill(child.pid, 'SIGKILL')
    },
  }
  const parser = claudeLong.createParser(
    { cwd: folder },
    {
      record: (record) => {
        records.push(record)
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
  const args = claudeDriver.buildArgs({
    ...{
      workspace: folder,
      permission: 'workspace-write',
      model,
      sessionId: options.resume ?? null,
    },
    ...{ settingsPath, denyPaths: [], denyFiles: [], instructionsFile: note },
    denyWrites: { folders: [], settings: [join(homedir(), '.claude')] },
    long: { asks: true },
  })
  const began = Date.now()
  try {
    const { exitCode } = await new Promise<{ exitCode: number | null }>((resolve, reject) => {
      const running = spawn(command.file, [...command.args, ...args], {
        ...{ cwd: folder, detached: true, stdio: ['pipe', 'pipe', 'ignore'] },
        env: { ...locator.childEnv(), ...claudeLong.env },
      })
      child = running
      const { stdin, stdout } = running
      const limit = setTimeout(() => {
        turn.late = true
        endPrograms(folder)
        control.kill()
      }, limitMs)
      let rest = ''
      stdout.setEncoding('utf8').on('data', (piece: string) => {
        const lines = (rest + piece).split('\n')
        rest = lines.pop() ?? ''
        for (const line of lines) if (line.trim()) take(parser.parse(line))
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
    take(parser.finish?.() ?? [])
    const tookMs = Date.now() - began
    await new Promise((resolve) => setTimeout(resolve, 500))
    return {
      ...{ ...turn, records, asked, exitCode, tookMs, left: programsIn(folder).length },
      ...{ work: work.value(new Date().toISOString()), lost: parser.lossReason?.() ?? null },
    }
  } finally {
    host.end()
    endPrograms(folder)
    chmodSync(own, 0o700)
    rmSync(own, { recursive: true, force: true })
  }
}
