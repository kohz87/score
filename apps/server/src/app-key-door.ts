import type { SecurityPassword } from './auth/security-password.ts'
import type { EnginePort } from './engines/registry.ts'
import type { KeyDoorDeps } from './http/key-door.ts'
import type { ScoreParts } from './start-server-score.ts'

/** What every place that takes a key asks. `port` reads its agents now, not from what Score last knew. */
export const keyDoorOf = (
  score: ScoreParts,
  port: EnginePort,
  security: SecurityPassword | undefined,
): KeyDoorDeps => ({
  ...{ port, keys: score.keys, security },
  // Codex runs without walls (decision 198).
  facts: () => ({
    codexConfined: false,
    confinedScoreLocal: score.tools.sandboxes.localOffer(false).ready,
  }),
})
