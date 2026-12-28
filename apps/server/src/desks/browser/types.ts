import type { BrowserAction } from '../../runtimes/score/tools/types.ts'

/** Its message is a sentence for the agent. Nothing of a page is in it, except a site's name. */
export class BrowserError extends Error {}

export interface PageState {
  /** `hostKeyOf` of the page; null for an empty page, an error page and anything that isn't http or https. */
  site: string | null
  /** Scheme, host and path; no query, it can hold secrets. */
  address: string
  title: string
  loading: boolean
  /**
   * What happened that the agent should know: a stopped way to another site, a dialog that was answered, a part that isn't
   * shown. Each is told once, in the next result. They can quote the page: they are its content, not Score's word.
   */
  notes: string[]
}

export interface Element {
  /** `e<number>`; of the last reading only. */
  ref: string
  role: string
  name: string
  /** Never of a password field. */
  value?: string
  kind: 'link' | 'button' | 'field' | 'password' | 'choice'
  /** Only of a password field: whether something is in it. */
  filled?: boolean
}

export type ClickOrTypeOrKey = Extract<BrowserAction, { do: 'click' | 'type' | 'key' }>

/** How wide and high the page is shown, in pixels. */
export interface PageSize {
  width: number
  height: number
}
/** A picture larger than this is taken again at half its size. */
export const PICTURE_BYTES = 1_000_000

/** What the permission was given for. `target` is `targetOf` the element; it isn't looked at for a key. */
export interface Expected {
  site: string
  target: string
}

export interface PageReading {
  state: PageState
  text: string
  elements: Element[]
  /** There is more on the page than this. */
  more: boolean
}

export interface Browser {
  state(): PageState
  /** Goes to an address the gate has allowed. Each further site on the way is asked about with `onLeave`. */
  open(url: string, signal: AbortSignal): Promise<PageState>
  read(signal: AbortSignal): Promise<PageReading>
  /** Drops the last reading and everything that wasn't told yet: somebody else used the page. */
  forget(): void
  /** Refuses while a password stands on the page, in a field of its site or of a part in its process. */
  look(signal: AbortSignal): Promise<{ state: PageState; png: Buffer; half?: true }>
  act(action: ClickOrTypeOrKey, expected: Expected, signal: AbortSignal): Promise<PageState>
  back(signal: AbortSignal): Promise<PageState>
  /** In pixels, down when positive. */
  scroll(by: number, signal: AbortSignal): Promise<PageState>
  /** Only with `BrowserDeps.app`. It stays for every page until the desk goes off. */
  size(size: PageSize, signal: AbortSignal): Promise<PageState>
  /** For `ms`, or until `text` stands on the page; looking for it is a new reading. `found` is null without a text. */
  wait(
    asked: { ms: number; text: string | null },
    signal: AbortSignal,
  ): Promise<{ state: PageState; found: boolean | null }>
  /** What went wrong on the pages since the last time it was asked, oldest first. Only with `BrowserDeps.app`. */
  errors(): string[]
}

export const BROWSER_WAITS = {
  /** For the answer whether a page may go to another site. */
  leaveMs: 5_000,
  loadMs: 10_000,
  quietMs: 500,
  allMs: 15_000,
  /** Between two looks at an element that moves. */
  stillMs: 100,
}
export type BrowserWaits = typeof BROWSER_WAITS

export interface BrowserDeps {
  /** May the page go from one site to another (`hostKeyOf` of both, `from` empty when there was none)? */
  onLeave(from: string, to: string): Promise<boolean>
  /** A page asked for something at this place (`hostKeyOf`), also a part of it or its worker. Told often. */
  onRequest?(site: string): void
  /** The control line has ended: the desk isn't usable any more. */
  onClosed(): void
  waits?: BrowserWaits
  /**
   * The page is an app that is being worked on, and nothing else is reached: its errors are kept, its size outlives this
   * line, and its made-up passwords may be typed and be seen in a picture.
   */
  app?: { size: PageSize | null }
}
