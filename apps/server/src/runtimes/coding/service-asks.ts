import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ApprovalChoice } from '@score/contract'
import { onlyLooks } from '../../domain/goals/work/gate.ts'
import { originOfTurn } from '../../domain/work/origin.ts'
import { AskSocket } from './asks/ask-socket.ts'
import type { TurnBox } from './agent-box/agent-box.ts'
import { CodingAsks, type AskTurn } from './asks/asks.ts'
import { contentOf, realOf } from './asks/files.ts'
import type { Asker } from './asks/ask-session.ts'
import { TurnClock } from './asks/turn-clock.ts'
import type { driverFor } from './drivers.ts'
import { helpMismatch } from './help-check.ts'
import { NO_SCREEN_HERE } from './instructions.ts'
import type { StopReason } from './process.ts'
import { McpSession } from './screen/mcp-session.ts'
import { SCREEN_SERVER, type CodingScreens, type ScreenLaunch } from './screen/types.ts'
import { CodingRuntimeBox } from './service-box.ts'
import type { ActiveRun, CodingRuntimeDeps } from './service-types.ts'
import { codingScreen, type StoredCodingAgent } from './store.ts'
import type { TerminalInfo } from './translate-types.ts'
import type { ParserNotes } from './unknown-record.ts'

const BRIDGE_FILE = fileURLToPath(new URL('./asks/ask-bridge.mjs', import.meta.url))
/** Between a program and one of Score's tool servers. */
export const LINE_FILE = fileURLToPath(new URL('./screen/screen-bridge.mjs', import.meta.url))
/** Claude Code ends a call of a tool that is silent this long; its own limit is 30 minutes, shorter than a card waits. */
const TOOL_WAIT_MS = 4_000_000

export type Driver = ReturnType<typeof driverFor>

/** Whether a turn may ask, and what it needs for it (RT.CC-11). */
export interface TurnAsks {
  /** The program's file of MCP servers for this launch, with the bridge in it. */
  configFor(attempt: number, temporary: string[]): Promise<string | null>
  /** When what started the program ends it, whatever Score's own clock says. */
  hardDeadline: number
  end(): void
}

/** The program's questions to the person: which turns may ask, over what, and what ends it. */
export abstract class CodingRuntimeAsks extends CodingRuntimeBox {
  protected readonly line: AskSocket
  /** Set once, before the first turn. */
  screens: CodingScreens | null = null
  /** Made for the first turn that may ask. */
  private asks: CodingAsks | null = null
  private noMore = false
  /** Per version: whether its help still describes how it asks. */
  private readonly canAsk = new Map<string, boolean>()

  constructor(deps: CodingRuntimeDeps) {
    super(deps)
    this.line = new AskSocket({
      runtimeDir: deps.askDir ?? process.env['XDG_RUNTIME_DIR'] ?? tmpdir(),
      onError: deps.onError,
    })
  }

  private asking(): CodingAsks | null {
    const { db, ingest, onError, askTimes, policy } = this.deps
    // Who can't hear of an answer can't ask.
    if (this.noMore || ingest.onCommitted === undefined) return null
    this.asks ??= new CodingAsks({
      ...{ db, onError, ...askTimes },
      ingest: { submit: ingest.submit, onCommitted: ingest.onCommitted },
      contentOf,
      kept: () => {
        const { folders, settings } = this.denyWrites()
        return {
          ...{ folders: [...this.denyPaths(), ...folders], files: this.denyFiles(), settings },
          ...{ home: policy.home, real: realOf },
        }
      },
    })
    return this.asks
  }

  /** The engine's `deliverDecision`: the person's answer to a card of a program. */
  decide(req: {
    approvalId: string
    runId: string | null
    requestId: string
    choice: ApprovalChoice
  }): 'applied' | 'not_pending' {
    return this.asks?.answered(req) ?? 'not_pending'
  }

  protected override requestStop(entry: ActiveRun, reason: StopReason): void {
    // First of all: an answer that comes while the program is being stopped allows nothing.
    this.asks?.stop(entry.runId)
    void entry.endScreen?.()
    entry.endMemory?.()
    super.requestStop(entry, reason)
  }

  /** The files of one launch are its own, and nobody else can read them. */
  protected fileFor(entry: ActiveRun, attempt: number, temporary: string[]) {
    const dir = join(this.deps.home, 'coding', entry.agentId)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return (kind: string, value: unknown): string => {
      const path = join(dir, `${kind}-${entry.runId}-${attempt}.json`)
      temporary.push(path)
      // Never into a file that is there already: it could be open to others.
      writeFileSync(path, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
      return path
    }
  }

  /** The turn's screen, for one launch of its program. Null: it has none (decision 249). */
  protected async screenOf(
    entry: ActiveRun,
    attempt: number,
    temporary: string[],
  ): Promise<ScreenLaunch | null> {
    const { agentId, runId, turnId } = entry
    // Of a launch before this one.
    await entry.endScreen?.()
    // Nobody sits at a step of a job's run, and its rights were approved without a screen.
    const turn =
      entry.owner || entry.unattended
        ? null
        : (this.screens?.begin({ agentId, runId, turnId }) ?? null)
    if (!turn) return null
    let token: string | undefined
    entry.endScreen = async () => {
      if (token !== undefined) this.line.forget(token)
      await turn.end().catch((error: unknown) => this.deps.onError?.(error))
    }
    try {
      const socket = await this.line.listen()
      token = this.line.expectSession((send) => new McpSession(send, turn, this.deps.onError))
      const file = this.fileFor(entry, attempt, temporary)
      const start = {
        command: process.execPath,
        args: [LINE_FILE, file('screen', { socket, token })],
      }
      return {
        ...{ ...start, waitMs: TOOL_WAIT_MS },
        file: file('mcp-screen', {
          mcpServers: { [SCREEN_SERVER]: { type: 'stdio', ...start, timeout: TOOL_WAIT_MS } },
        }),
      }
    } catch (error) {
      this.deps.onError?.(error)
      return null
    }
  }

  /** What this turn is told of the agent's own screen: null when it has it, or when its words were approved as they are. */
  protected screenWords(entry: ActiveRun, screen: ScreenLaunch | null): string | null {
    if (screen !== null || entry.owner) return null
    const kind = codingScreen(this.deps.db.sqlite, entry.agentId)
    return kind === null ? '' : NO_SCREEN_HERE[kind]
  }

  protected closeAsks(): void {
    this.noMore = true
    this.asks?.close()
    this.line.close()
  }

  /**
   * The room and job of a turn that a person watches, or null. Only their own message, in a chat or room, and what agents hand
   * on from it: nobody sits at a schedule, a trigger, an app, a step of a job's run or a summary Score writes by itself.
   */
  protected watchedJob(entry: ActiveRun): string | null {
    if (entry.unattended) return null
    const { sqlite } = this.deps.db
    const turn = sqlite
      .prepare('SELECT job_id, purpose FROM message_runs WHERE turn_id = ?')
      .get(entry.turnId) as { job_id: string | null; purpose: string | null } | undefined
    if (!turn?.job_id || turn.purpose !== null || onlyLooks(sqlite, entry.turnId)) return null
    return originOfTurn(sqlite, entry.turnId) === 'person' ? turn.job_id : null
  }

  /** What answers the questions of a turn. Null: nobody can be asked, or its agent isn't what it was started as. */
  protected askerOf(
    entry: ActiveRun,
    agent: StoredCodingAgent,
    turn: Pick<AskTurn, 'jobId' | 'label' | 'folder' | 'clock' | 'long' | 'box'>,
  ): Asker | null {
    const { runId } = entry
    return (
      this.asking()?.begin({
        ...{ ...turn, runId, agentId: agent.id },
        waits: (waits) => this.waitsForPerson(entry, agent, waits),
      }) ?? null
    )
  }

  protected waitsForPerson(entry: ActiveRun, { runtime }: StoredCodingAgent, waits: boolean): void {
    entry.asking = waits
    this.places.asks(runtime, entry.runId, waits)
    void this.tellWaits()
  }

  protected endAsker(runId: string): void {
    this.asks?.stop(runId)
  }

  /** Null: this turn doesn't ask, and what would ask is refused by the program as before. */
  protected async asksOf(
    entry: ActiveRun,
    agent: StoredCodingAgent,
    driver: Driver,
    folder: string,
    turnMs: number,
    box: TurnBox | null,
  ): Promise<TurnAsks | null> {
    if (!driver.asks || agent.permission !== 'workspace-write') return null
    if (!this.asking()) return null
    const jobId = this.watchedJob(entry)
    if (jobId === null) return null
    if (!(await this.versionAsks(driver))) {
      entry.cantAsk = true
      return null
    }
    const clock = new TurnClock(
      turnMs,
      () => this.requestStop(entry, 'timeout'),
      this.deps.askTimes?.turnWaitMs,
    )
    const { runId } = entry
    const asker = this.askerOf(entry, agent, {
      ...{ jobId, label: driver.label, folder, clock, box: box?.questions },
    })
    const tokens: string[] = []
    const end = () => {
      clock.stop()
      this.endAsker(runId)
      for (const token of tokens) this.line.forget(token)
    }
    if (!asker) {
      end()
      return null
    }
    return {
      hardDeadline: Date.now() + TurnClock.hardMs(turnMs, this.deps.askTimes?.turnWaitMs),
      end,
      configFor: async (attempt, temporary) => {
        try {
          const socket = await this.line.listen()
          const token = this.line.expect(asker)
          tokens.push(token)
          const file = this.fileFor(entry, attempt, temporary)
          const ticket = file('ask', { socket, token })
          return file('mcp', {
            mcpServers: {
              score: {
                ...{ type: 'stdio', command: process.execPath, args: [BRIDGE_FILE, ticket] },
                timeout: TOOL_WAIT_MS,
              },
            },
          })
        } catch (error) {
          this.deps.onError?.(error)
          return null
        }
      },
    }
  }

  /** A version Score wasn't tried with has to describe the flags as declared. What can't be read counts as "no". */
  private async versionAsks(driver: Driver): Promise<boolean> {
    const check = driver.asks!
    const { version } = await this.deps.locator.detect(driver)
    if (version === null) return false
    if (check.versions.includes(version)) return true
    const key = `${driver.runtime}@${version}`
    const known = this.canAsk.get(key)
    if (known !== undefined) return known
    const help = await this.deps.locator.help(driver, check.help.args)
    // Not remembered: the next turn may be able to read it.
    if (help === null) return false
    const can = helpMismatch(help, check.help) === null
    this.canAsk.set(key, can)
    return can
  }

  /** What Score says under the answer; empty: nothing. The log has it whatever became of the turn. */
  protected async noticeOf(
    entry: ActiveRun,
    driver: Driver,
    notes: ParserNotes | undefined,
    status: TerminalInfo['status'],
  ): Promise<string> {
    const { person = [], log = [] } = notes ?? {}
    for (const text of [...person, ...log]) this.deps.onNote?.(text)
    if (status !== 'completed') return ''
    return [await this.cantAskNote(entry, driver), ...person].filter(Boolean).join('\n\n')
  }
  /** The sentence under the reply, the first time a version can't ask; `''` afterwards. */
  private async cantAskNote(entry: ActiveRun, driver: Driver): Promise<string> {
    if (!entry.cantAsk) return ''
    const { version } = await this.deps.locator.detect(driver)
    const key = `cant_ask:${driver.runtime}@${version ?? 'unknown'}`
    const { changes } = this.deps.db.sqlite
      .prepare("INSERT INTO meta (key, value) VALUES (?, '1') ON CONFLICT (key) DO NOTHING")
      .run(key)
    return Number(changes) === 0
      ? ''
      : `${driver.label} ${version ?? ''} can’t pass its questions on to you in a way Score knows, so what it would ask about is refused. Score says this once for each version.`
  }
}
