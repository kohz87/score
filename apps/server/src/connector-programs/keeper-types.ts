import type { ScoreDb } from '../db/index.ts'
import type { McpAsk } from '../net/mcp-elicit.ts'
import type { McpAnswer } from '../net/mcp-client.ts'
import type { DiskGuard } from '../runtimes/score/sandbox/disk-guard.ts'
import type { LocalUnits } from '../runtimes/score/sandbox/local-unit.ts'
import type { Clock } from '../runtimes/score/types.ts'
import type { BoxDeps, BoxPlan } from './box-start.ts'
import type { Line } from './line.ts'
import type { Said } from './said.ts'
import type { ProgramRuns } from './store.ts'
import type { ProgramRow } from './types.ts'

// What the keeper of running programs needs, and what it does for the others.

export interface KeeperDeps extends Omit<BoxDeps, 'runs' | 'units'> {
  db: ScoreDb
  runs: ProgramRuns
  units: Pick<LocalUnits, 'ready' | 'wrap' | 'list' | 'kill'> & BoxDeps['units']
  clock: Clock
  guard: DiskGuard
  /** Null, or why no program can be confined here. */
  unready(this: void): string | null
  /**
   * Compares the code on the disk and the folders with what was approved, and answers how it starts. Throws `ProgramError`.
   */
  checked(this: void, row: ProgramRow): Promise<Omit<BoxPlan, 'id' | 'place' | 'own' | 'internet'>>
  /** The tools as the program lists them after its start: they are stored before any of them is called. */
  listed(this: void, row: ProgramRow, tools: unknown[]): void
  /** Score's web proxy: it listens before the program is there, and ends after it. */
  proxy: { listen(id: string, socket: string): Promise<void>; close(id: string): Promise<void> }
}

export interface ProgramNow {
  running: boolean
  problem: string | null
  /** As it wrote it, secrets and all: whoever shows it takes them out, those it was given itself too. */
  said: Said
}
/** `hidden`: the values that the program had which answered. They may be others than those that are stored by now. */
export type ProgramAnswer = McpAnswer & { hidden: readonly string[] }
export interface ProgramKeeper {
  /**
   * Calls a tool of it, and starts it for that if it doesn't run. `may` is asked when it runs and has listed its tools, and
   * nothing is awaited between its answer and the call.
   */
  call(
    id: string,
    tool: Parameters<Line['call']>[0],
    may: () => boolean,
    signal: AbortSignal,
    ask?: McpAsk,
  ): Promise<ProgramAnswer>
  /** Asks a running one again for its tools, or starts it, which asks too. */
  list(id: string, signal: AbortSignal): Promise<void>
  state(id: string): ProgramNow
  /** The person wants it once more, whatever happened before. */
  tryAgain(id: string): void
  /** It is another program now: what the old one wrote is nobody's any more. */
  forgetSaid(id: string): void
  /** False: nobody could see that all of it ended. */
  stop(id: string): Promise<boolean>
  /** Runs one box that isn't the connector's own program, as its only process: what fetches code. */
  alone(
    plan: BoxPlan,
    ms: number,
    signal: AbortSignal,
  ): Promise<{ code: number | null; said: string }>
  /** Ends what an earlier server left. Until it is known what that is, nothing starts. */
  cleanUp(): Promise<void>
  close(): Promise<void>
}
