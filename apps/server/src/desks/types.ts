// A desk: one confined box without a network, with a screen and one browser in it (RT.R6-0, docs/design/SPIKE-desk.md).

/** An agent's id, or `shared` for the browser with the person's own sign-ins. */
export type DeskId = string
export const SHARED_DESK = 'shared'

/** What an agent sees and operates in its box: one browser, or a Linux desktop for any program (decision 261). */
export type ScreenKind = 'browser' | 'desktop'

/** The only ways in and out: three sockets as files, mode 0600, in a folder of mode 0700. */
export interface DeskPaths {
  folder: string
  /** The screen, for the viewer. */
  rfb: string
  /**
   * The browser's control line: JSON messages, each ended by a NUL character. On a desktop the line of the program that
   * operates it (`desktop/driver-line.ts`): one message a line.
   */
  control: string
  /** Score's own web proxy listens here; the desk's browser has no other way out. */
  proxy: string
  /** What runs in it, whatever the agent's setting says by now. Left out: a browser. */
  kind?: ScreenKind
}

export type DeskState = 'off' | 'starting' | 'running' | 'unavailable'

/** What a person can do about a desk that can't start: turn it on, set this computer up, or let it try again. */
export type DeskWhy = 'switched_off' | 'not_ready' | 'failed'

/** When its line broke, and its box said nothing better. */
export const DESKTOP_BROKE = 'The desktop ended by itself, or the program that operates it did.'

/** Its message is a sentence for the person and the agent. */
export class DeskError extends Error {}

export interface Desks {
  state(id: DeskId): { state: DeskState; reason: string | null }
  /** Starts it if needed. Throws `DeskError`. */
  open(id: DeskId, signal: AbortSignal): Promise<DeskPaths>
  /** It is in use: keeps it from going off by itself. */
  used(id: DeskId): void
  /** `unconfirmed`: nobody could see that all of it ended. */
  stop(id: DeskId): Promise<'gone' | 'unconfirmed'>
  close(): Promise<void>
}
