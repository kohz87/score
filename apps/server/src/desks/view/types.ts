import type { Socket } from 'node:net'
import type { DeskWhy } from '../types.ts'

export const MAX_SIDE = 4096

type BotScreenState = 'running' | 'off' | 'sandboxed' | 'human' | 'unavailable'
export interface BotScreenStatus {
  state: BotScreenState
  width?: number
  height?: number
  frameSeq?: number
  reason?: string
  /** Beside `off`: it is coming up, or waits for a place. */
  starting?: true
  /** Beside `unavailable`. */
  why?: DeskWhy
  /** The page on this picture (`page-shown.ts`). */
  address?: string
  /** The agent whose turn has the shared browser. */
  agent?: { id: string; name: string }
  control?: { takeoverId: string; since: string; idleExpiresAt: string; expiresAt: string }
}
/** `small`: half as wide and half as high, for a phone. */
export type BotScreenSize = 'small' | 'full'
export interface BotScreenFrame {
  seq: number
  png: Buffer
}

/** A takeover Score holds: the screen's lease names `viewerId` at `epoch`, and only `owner` (a browser session) uses it. */
export interface BotControl {
  takeoverId: string
  viewerId: string
  epoch: number
  owner: string
  since: number
  lastInput: number
  expiresAt: number
  /** Keys and buttons this takeover holds down on the screen, released when it ends while the lease is still Score's. */
  held?: { keys: Set<number>; buttons: number; x: number; y: number }
}
export const CONTROL_IDLE_MS = 5 * 60_000

/** Who holds a screen: its agent, or a person's viewer. `epoch` counts the changes of hands. */
export interface LeaseView {
  holder: 'agent' | 'human'
  viewerId: string | null
  epoch: number
}
/** A lease that can't be read: a person holds the screen, and it is nobody's viewer (never Score's). */
export const UNREADABLE_LEASE: LeaseView = {
  holder: 'human',
  viewerId: 'unreadable-lease',
  epoch: -1,
}

/** `socket` lies directly in `folder`: the viewer checks who owns both, and refuses any other place. */
export interface ScreenPlace {
  folder: string
  socket: string
  /** The name in `folder` is a link that Score made there itself, to the socket of a desktop it has a handle on. */
  held?: true
}
export interface ScreenSource {
  /** Where the screen of this id is, or why there is none. */
  place(id: string): Promise<
    | ScreenPlace
    | {
        state: 'off' | 'sandboxed' | 'unavailable'
        reason?: string
        starting?: true
        why?: DeskWhy
      }
  >
  /**
   * Whether the screen is still there, asked in the very step that connects: between `place` and that the desk may have gone
   * off, and nobody asks for a line to one that is known to be gone. Left out: nobody can tell.
   */
  still?(id: string, place: ScreenPlace): boolean
  /** Who holds it now. A failure counts as a person holding it. */
  lease(id: string): Promise<LeaseView>
}

export interface BotScreenOptions {
  source: ScreenSource
  /** Score's own UID: the socket must belong to it. */
  uid?: number
  connect?: (path: string) => Socket
  clock?: () => number
  /** A takeover ended because the lease no longer names it (handed back elsewhere, another viewer took over). */
  onLost?: (agentId: string, control: BotControl) => void
}
