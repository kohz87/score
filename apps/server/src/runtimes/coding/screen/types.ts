import type { z } from 'zod'
import type { AppSeals } from '../../../work-apps/store.ts'

// What a coding agent's program gets of a screen for one turn (decision 249): a few tools over Score's own tool server, the
// one that brings its questions to the person.

/** Its name in both programs. The person's own servers could have a plainer one. */
export const SCREEN_SERVER = 'score_screen'

export interface ScreenAnswer {
  text: string
  /** A picture for the model, as the program takes it: in the answer itself. */
  png?: Buffer
  /** The same, when it would be too large as a PNG. */
  jpeg?: Buffer
  failed?: true
}
export interface ScreenPicture {
  type: 'image/png' | 'image/jpeg'
  bytes: Buffer
}
export interface ScreenTool {
  name: string
  description: string
  input: z.ZodType
}

/** One turn's hold on its agent's screen. It names no agent, chat or run: they are those of the turn it was made for. */
export interface ScreenTurn {
  tools: readonly ScreenTool[]
  call(name: string, input: unknown, signal: AbortSignal): Promise<ScreenAnswer>
  /** Nothing of the screen or the app is left afterwards. Any number of times. `why`: the sentence for calls that still come. */
  end(why?: string): Promise<void>
}

export interface CodingScreens {
  /** Null: this turn has no screen. */
  begin(turn: { agentId: string; runId: string; turnId: string }): ScreenTurn | null
  /** Its switch was turned off: what it has of a screen ends now. */
  stop(agentId: string): Promise<void>
  /** Why no Linux desktop can start here, as a sentence; null: one can. */
  noDesktop(): string | null
  /** Whether the app of this goal runs now. */
  appRuns(goalId: string): boolean
  /** For the routes with what a person says of an app: why none can run now, and the seals of its values. */
  unready(): string | null
  needsPostgres(): string | null
  /** Whether enough memory is free for one more app, and enough of the disk where this copy is. */
  hasRoom(copy: string | null): Promise<boolean>
  seals: AppSeals
}

/** How a program starts the tool server for one launch. */
export interface ScreenLaunch {
  command: string
  args: string[]
  /** The same as Claude Code reads it: a file of MCP servers. */
  file: string
  /** How long one call may take, in ms: a person may have the screen meanwhile. */
  waitMs: number
}
