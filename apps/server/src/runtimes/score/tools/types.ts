import type { WebSearchServiceId, WebSource } from '@score/contract'
import type { DesktopAction } from '../../../desks/desktop/actions.ts'
import type { Allowed } from './allowed.ts'
import type { ServerQuestion, ServerSaid } from './server-question.ts'

// What a tool call of a Score agent is, from the model's words to the result (RT-runtime.md 7, brief RT.R3-1).

/** Where a call runs. A change of any field makes an earlier permission void. */
export interface Place {
  /** `desk`: on the agent's own screen, in its browser or on its Linux desktop; `shared-desk`: in the one with the person's sign-ins. */
  sandbox: 'docker' | 'local' | 'desk' | 'shared-desk'
  network: boolean
  /** The workspace, as a real path. */
  folder: string
}

/** What the model asked for, unchecked; a vendor's own call is `ToolCall` in `../types.ts`. `requestId` is `<runId>:<step>:<call>`. */
export interface AskedCall {
  requestId: string
  runId: string
  step: number
  call: number
  name: string
  args: unknown
}

/**
 * A call whose arguments were checked. A `switch` over `tool` has no default, so a new kind doesn't compile until each place
 * handles it.
 */
export type CheckedCall =
  | { tool: 'shell'; command: string; timeoutMs: number }
  | { tool: 'read_file'; path: string; offset: number; limit: number }
  | { tool: 'search_files'; pattern: string; path: string }
  | { tool: 'write_file'; path: string; text: string }
  | { tool: 'edit_file'; path: string; old: string; new: string }
  | { tool: 'web_fetch'; url: string }
  | SearchCall
  /** Address and digest are of the tool as the model was shown it. One that moved or changed since is another call. */
  | {
      tool: 'mcp'
      serverId: string
      address: string
      name: string
      toolDigest: string
      args: Record<string, unknown>
    }
  | { tool: 'own'; name: string; args: Record<string, unknown> }
  /** `site`: `hostKeyOf` of the page it acts on, or opens. */
  | { tool: 'browser'; desk: 'own' | 'shared'; action: BrowserAction; site: string }
  /** On the agent's own Linux desktop. `close`: it may go off. */
  | { tool: 'desktop'; action: DesktopAction | { do: 'close' } }

/**
 * The words go to what was chosen when it was asked, a connection or a search service; through another one it is another call.
 * `need` is there only when it is sent: a service gets the words to search for and nothing else.
 */
export type SearchCall = { tool: 'web_search'; query: string; origin: string } & (
  | { need: string; providerId: string; service?: never }
  | { service: WebSearchServiceId; need?: never; providerId?: never }
)

// prettier-ignore
export const BROWSER_KEYS = [
  'Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown', 'Space',
] as const
export type BrowserKey = (typeof BROWSER_KEYS)[number]

/** `ref` names an element of the last reading; `target` is what it said there, for the card and to see that it is the same. */
export type BrowserAction =
  | { do: 'open'; url: string }
  | { do: 'read' | 'look' | 'back' }
  | { do: 'scroll'; by: number }
  | { do: 'click'; ref: string; target: string }
  /** `replaces`: something is in the field, and the text takes its place. */
  | { do: 'type'; ref: string; target: string; text: string; enter: boolean; replaces: boolean }
  | { do: 'key'; key: BrowserKey }
  /** The desk may go off. */
  | { do: 'close' }

/** An element of the last reading, as Score itself saw it: never in the model's words. */
export interface SeenElement {
  /** `hostKeyOf` of the page it was read on. */
  site: string
  /** `targetOf` in `desks/browser/page-text.ts`. */
  target: string
  password: boolean
  /** Something is in it already. */
  holds: boolean
}
/** The browser a session uses now. */
export interface BrowserNow {
  desk: 'own' | 'shared'
  /** `hostKeyOf` of the page it shows; null for none. */
  site: string | null
  /** Whether this session opened that site there itself, with a permission. */
  opened: boolean
  /** Null: the last reading of this session has no such element, or there is a newer page. */
  element(ref: string): SeenElement | null
}

/** `unknown`: it was started, and nobody can say whether it was done. It is never started again. */
export interface ToolResult {
  state: 'ok' | 'error' | 'unknown'
  text: string
  /** What the tool saw, kept in the media store; the model gets it as a picture where it can read one. */
  picture?: { mediaId: string }
  /** The page a browser call left, for Watch: scheme, host and path, and its title. */
  page?: { address: string; title: string }
  /** The pages a web search rests on, as links for the person. */
  sources?: readonly WebSource[]
  /** Of a connector: why it wasn't done, in a few words for the card, and whose words they are. */
  why?: { by: 'server' | 'score'; words: string }
}

/**
 * Brings what a connector's server asks to the person. `first`: it asked nothing about this call before, not even something that
 * Score declined by itself. `alone`: nothing else can go to that server meanwhile. `over`: aborted
 * when the call has ended, and nobody needs the answer any more.
 */
export type AskServer = (asked: {
  question: ServerQuestion
  first: boolean
  alone: boolean
  over: AbortSignal
}) => Promise<ServerSaid>

/** Runs one kind of tool. The first line of every `run` is `take(allowed)`. */
export interface ToolRunner {
  run(allowed: Allowed, signal: AbortSignal, ask?: AskServer): Promise<ToolResult>
}
