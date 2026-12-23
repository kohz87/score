import type { FileRequest } from './file-request-types.ts'
import type { Place } from './types.ts'

// One program in one new sandbox, whatever it is made of: Docker (RT.R3-4) or this computer (RT.R3-14).

export type SandboxProgram =
  | { kind: 'shell'; command: string }
  | { kind: 'files'; request: FileRequest }
  /**
   * Only for a person's command, such as Git. `args`: the program's full path and then its arguments, each handed over as it
   * is: no shell reads them. `stdin`: all of its input, which then ends. Variables: `/usr/bin/env`, `A=b`, the program.
   */
  | { kind: 'program'; args: readonly [string, ...string[]]; stdin: Buffer }

/** Whose a sandbox is: a run's, or a command's that a person started in Code (RT.U4). Never both, and never nobody's. */
export type SandboxOwner =
  | { runId: string; agentId: string; codeCommandId?: undefined }
  | { codeCommandId: string; runId?: undefined; agentId?: undefined }

export interface SandboxRequest {
  requestId: string
  /** A person's command runs in Docker only and without network; another place is `unavailable`. */
  for: SandboxOwner
  place: Place
  program: SandboxProgram
  timeoutMs: number
  signal: AbortSignal
  /**
   * Only for a person's command: what it prints, while it runs, at most four times a second and never after `run` has
   * answered. Plain text without keys and control codes, whole lines but for the last piece; of each stream the first 1 MB.
   * What may be the start of a key waits for its end. The answer then holds no output: this is all of it. After
   * `unavailable` the pieces are Docker's words, not the command's. What it throws is dropped, and it isn't called again.
   */
  onPiece?: (text: string) => void
}

/** A program without a shell, and pieces, are for people's commands: an agent's call never asks for either. */
export const asksTooMuch = ({ for: owner, program, onPiece }: SandboxRequest): boolean =>
  owner.codeCommandId === undefined && (program.kind === 'program' || onPiece !== undefined)

/**
 * `cut`: there was more output than was kept, or may have been: a program that was ended can stop in the middle of a key.
 * Hand it on to `toolText`. `unavailable`: nothing ran, and it never runs anywhere else instead.
 */
export type SandboxEnd =
  | { kind: 'exited'; code: number; out: Buffer; err: Buffer; cut: boolean }
  | { kind: 'timeout'; out: Buffer; err: Buffer; cut: true }
  /** `why`: a sentence, when Score ended it because of the disk. */
  | { kind: 'stopped'; out: Buffer; err: Buffer; cut: true; why?: string }
  | { kind: 'unavailable' }

export interface Sandbox {
  run(request: SandboxRequest): Promise<SandboxEnd>
}
