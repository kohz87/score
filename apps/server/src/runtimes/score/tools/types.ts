import type { Allowed } from './allowed.ts'

// What a tool call of a Score agent is, from the model's words to the result (RT-runtime.md 7, brief RT.R3-1).

/** Where a call runs. A change of any field makes an earlier permission void. */
export interface Place {
  sandbox: 'docker' | 'local'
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

/** `unknown`: it was started, and nobody can say whether it was done. It is never started again. */
export interface ToolResult {
  state: 'ok' | 'error' | 'unknown'
  text: string
}

/** Runs one kind of tool. The first line of every `run` is `take(allowed)`. */
export interface ToolRunner {
  run(allowed: Allowed, signal: AbortSignal): Promise<ToolResult>
}
