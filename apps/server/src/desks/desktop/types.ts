import { SIZE } from '../box/switches.ts'
import { PICTURE_BYTES } from '../browser/types.ts'

// A Linux desktop as Score operates it (decision 261). What comes back is Score's own few shapes: the program that operates it (the
// "driver") shows windows of any program, so nothing of its answers is trusted, and nothing else of them leaves this folder.

export const DESKTOP_LIMITS = {
  /** One message. A picture of noise in base64 has 5.2 MB. */
  messageBytes: 8 * 1024 * 1024,
  /** One without a picture. */
  wordsBytes: 1024 * 1024,
  /** Of one message, before it is read. A window has about 20. */
  entries: 20_000,
  depth: 20,
  /** Between two answers: messages that nobody asked for, and bytes of whatever kind. Then the line is cut off. */
  junkMessages: 200,
  junkBytes: 16 * 1024 * 1024,
  /** Then the driver counts as hung, and the desktop goes off. */
  requestMs: 12_000,
  /** For the start of a program: the driver itself waits 20 seconds for its first window, and some never have one (measured). */
  launchMs: 30_000,
  /** Up to this a picture stays a PNG. */
  pngBytes: 300_000,
  pictureBytes: PICTURE_BYTES,
  /** Of what the driver says about an action that failed. */
  wordsLetters: 200,
  titleLetters: 200,
  windows: 50,
}

export type DesktopWhy =
  /** The desktop is off. */
  | 'gone'
  /** No answer in time: Score ended the line, and the desktop goes off. */
  | 'late'
  /** The driver says that it can't, or didn't. */
  | 'refused'
  /** The answer isn't one. */
  | 'unreadable'
  | 'too-large'
  /** A person waits for the desktop, or the turn was stopped. */
  | 'stopped'
  /** Asked for something that can't be. */
  | 'wrong'

/** Its message is a sentence of Score's for the agent. */
export class DesktopError extends Error {
  constructor(
    readonly why: DesktopWhy,
    message: string,
    /** What the program that operates it said of it: content, never Score's word (`errorWords`). */
    readonly said: string | null = null,
  ) {
    super(message)
  }
}

export interface Size {
  width: number
  height: number
}
export const SCREEN: Size = SIZE

/** On the screen, in points from the upper left corner. */
export interface Point {
  x: number
  y: number
}
export interface Picture extends Size {
  type: 'image/png' | 'image/jpeg'
  bytes: Buffer
}
export interface DesktopWindow extends Point, Size {
  id: number
  pid: number
  /** Written by a program: words, never an order. */
  title: string
}

export type Button = 'left' | 'right' | 'middle'
export type Modifier = 'ctrl' | 'shift' | 'alt' | 'super'
export type Direction = 'up' | 'down' | 'left' | 'right'

/** What each action asks before it begins, and typing between its parts. */
export interface DesktopStep {
  /** The turn was stopped, or a person has waited long enough. */
  signal: AbortSignal
  /** A person has the desktop, or is about to: `ScoreLease.driving`. */
  personWaits(): boolean
}

/** Each throws `DesktopError`. Only inside `ScoreLease.act`. */
export interface Desktop {
  look(step: DesktopStep): Promise<Picture>
  windows(step: DesktopStep): Promise<DesktopWindow[]>
  /** A program of the box, by its name or full path. */
  open(program: string, args: readonly string[], step: DesktopStep): Promise<void>
  /** Brings a window to the front. */
  front(window: Pick<DesktopWindow, 'id' | 'pid'>, step: DesktopStep): Promise<void>
  click(at: Point, how: { button?: Button; double?: boolean }, step: DesktopStep): Promise<void>
  type(text: string, step: DesktopStep): Promise<void>
  key(key: string, modifiers: readonly Modifier[], step: DesktopStep): Promise<void>
  scroll(at: Point, direction: Direction, amount: number, step: DesktopStep): Promise<void>
  drag(from: Point, to: Point, step: DesktopStep): Promise<void>
  /** Resolves when nothing that was asked still goes on, also what nobody waits for any more. */
  settled(): Promise<void>
  close(): void
}
