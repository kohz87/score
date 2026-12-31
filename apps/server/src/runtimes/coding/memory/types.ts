import type { ScreenLaunch, ScreenTurn } from '../screen/types.ts'

// The agent's own notes in Knowledge as a tool of its program: `remember`, `forget` and `recall`, as Score's own agents have them.

/** Its name in both programs. The person's own servers could have a plainer one. */
export const MEMORY_SERVER = 'score_memory'

/** One turn's way to the notes of its agent. It names no agent, chat or run: they are those of the turn it was made for. */
export interface MemoryTools extends Pick<ScreenTurn, 'tools' | 'call'> {
  /** From now on nothing is noted. Any number of times. */
  end(): void
}
export interface CodingMemory {
  /** Null: this turn has no such tool. */
  begin(turn: { agentId: string; runId: string; turnId: string }): MemoryTools | null
}
export type MemoryLaunch = ScreenLaunch
