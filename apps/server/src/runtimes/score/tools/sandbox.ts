import type { FileRequest } from './file-request-types.ts'
import type { Place } from './types.ts'

// One program in one new sandbox, whatever it is made of: Docker (RT.R3-4) or this computer (RT.R3-14).

export type SandboxProgram =
  { kind: 'shell'; command: string } | { kind: 'files'; request: FileRequest }

export interface SandboxRequest {
  requestId: string
  runId: string
  agentId: string
  place: Place
  program: SandboxProgram
  timeoutMs: number
  signal: AbortSignal
}

/**
 * `cut`: there was more output than was kept, or may have been: a program that was ended can stop in the middle of a key.
 * Hand it on to `toolText`. `unavailable`: nothing ran, and it never runs anywhere else instead.
 */
export type SandboxEnd =
  | { kind: 'exited'; code: number; out: Buffer; err: Buffer; cut: boolean }
  | { kind: 'timeout' | 'stopped'; out: Buffer; err: Buffer; cut: true }
  | { kind: 'unavailable' }

export interface Sandbox {
  run(request: SandboxRequest): Promise<SandboxEnd>
}
