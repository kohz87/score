import type { AgentSummary, Engine, KeyReader } from '@score/contract'
import { engineOfRuntime } from '../engines/engine-of.ts'

export interface KeyReaderFacts {
  /** Codex runs inside the sandbox (RT.R2-11 part B). */
  codexConfined: boolean
  /**
   * Score's own local shell does: the probe for its network setting passed (`confinementState`). It names nobody: without
   * a passing probe a local command doesn't start (invariant R3-14a), and Docker shows only the workspace.
   */
  confinedScoreLocal: boolean
}

/**
 * Whose agents run commands as the person's own account and so could read a stored key (RT-runtime.md 5.3). A `Record`
 * without a default: a new engine doesn't compile without an answer.
 */
const CAN_READ: Record<Engine, (facts: KeyReaderFacts) => boolean> = {
  hermes: () => true,
  codex: (facts) => !facts.codexConfined,
  // Its own rules keep it from some folders; no wall does.
  'claude-code': () => true,
  // Its turns run in Score's lock (RT.CC-4), which hides the keys.
  antigravity: () => false,
  score: () => false,
}

/** Every agent that could read a key now, by id. An agent of an engine that isn't run any more starts nothing. */
export function keyReaders(agents: readonly AgentSummary[], facts: KeyReaderFacts): KeyReader[] {
  return agents
    .flatMap(({ id, name, engine, runtime }) => {
      // A summary stored before engines were has only its runtime.
      const runs = engine === undefined ? engineOfRuntime(runtime) : engine
      return runs !== null && CAN_READ[runs](facts) ? [{ agentId: id, name, engine: runs }] : []
    })
    .sort((a, b) => (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0))
}
