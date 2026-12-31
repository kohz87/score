import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import { AGENT_BOX, createDeskUnits } from './desks/box/desk-units.ts'
import { codeAuthor } from './http/code-git.ts'
import { isInstallationId } from './installation-identity.ts'
import { memoryForProgram } from './knowledge/memory/agent-memory.ts'
import type { KnowledgeVault } from './knowledge/vault.ts'
import { NODE_DEPS } from './net/pinned-deps.ts'
import { redactKeys } from './redact-keys.ts'
import { createAgentBoxes, type AgentBoxes } from './runtimes/coding/agent-box/agent-box.ts'
import { keysAreShut } from './runtimes/coding/agent-box/keys-probe.ts'
import { createCodingMemory } from './runtimes/coding/memory/turn.ts'
import type { CodingMemory } from './runtimes/coding/memory/types.ts'
import type { BackendStatus } from './runtimes/coding/unit-backend.ts'
import { createPackageDoor } from './runtimes/coding/agent-box/package-door.ts'
import { pdeathsigSupport } from './runtimes/coding/pdeathsig-exec.ts'
import { realRunTool } from './runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from './runtimes/confine/find-bwrap.ts'
import { confinementState } from './runtimes/confine/state.ts'
import { toolText } from './runtimes/score/tools/tool-text.ts'
import { realClock } from './start-server-score.ts'
import { ownHostsOf } from './start-server-desks.ts'
import { noteDeskBase, workspaceBase } from './workspace/base.ts'
import { forbiddenForms } from './workspace/policy.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

/** For the log: how runs of coding programs are started. */
export const backendLine = (status: BackendStatus): string =>
  `Coding runs: ${
    status.kind === 'unit' && status.checks.some((c) => !c.ok)
      ? `paused (${status.note})`
      : status.kind === 'unit'
        ? 'supervised system services'
        : `process-group fallback (${status.checks
            .filter((c) => !c.ok)
            .map((c) => c.detail)
            .join('; ')})`
  }\n`

/** The notes of coding agents: as a tool of theirs, and what this returns, as text for their prompts. */
export function joinCodingMemory(
  coding: { ownMemory: CodingMemory | null },
  db: ScoreDb,
  vault: KnowledgeVault | undefined,
): (agentId: string) => string {
  coding.ownMemory = createCodingMemory({
    ...{ db, vault: () => vault, now: () => realClock.now() },
    toolText: (bytes) => toolText(bytes, redactKeys),
  })
  return (agentId) => db.read((sqlite) => memoryForProgram(vault, sqlite, agentId))
}

const AGAIN_MS = 30_000
const LOOKING = 'Score is still looking at what works on this computer'

/**
 * The only place that makes the closed boxes for commands of Claude Code (decision 266). Undefined where no real program is started, or nobody
 * knows whose Score this is.
 */
export function buildAgentBoxes(deps: {
  config: Config
  db: ScoreDb
  installationId: string | null
  onError(this: void, error: unknown): void
}): AgentBoxes | undefined {
  const { config, db, installationId, onError } = deps
  if (config.mode !== 'live' || !isInstallationId(installationId)) return undefined
  const runtimeDir = process.env.XDG_RUNTIME_DIR
  const units = createDeskUnits(realRunTool, installationId, runtimeDir, AGENT_BOX)
  const forbidden: string[] = []
  let keysShut = false
  let tested: number | null = null
  let testing = false
  const test = async () => {
    if (testing) return
    testing = true
    await units.test().catch(onError)
    const [bwrap, { python }] = [findBwrap(), pdeathsigSupport()]
    keysShut = bwrap.ok && python !== null && (await keysAreShut(bwrap.path, python))
    testing = false
    tested = Date.now()
  }
  const boxes = createAgentBoxes({
    home: config.home,
    desks() {
      const { base } = workspaceBase(config, db)
      noteDeskBase(db, base)
      return join(base, 'desks')
    },
    forbidden: () => forbidden,
    problem() {
      if (forbidden.length === 0) return LOOKING
      if (!units.ready() || !keysShut) {
        if (tested === null || Date.now() - tested > AGAIN_MS) void test()
        if (tested === null) return LOOKING
        return units.ready()
          ? 'the test that it keeps the keys of your session closed hasn’t passed'
          : 'this computer can’t limit how much memory it takes'
      }
      const { networkOff } = confinementState()
      return networkOff.passed ? null : 'the test of its walls hasn’t passed on this computer'
    },
    bwrap: () => findBwrap(),
    python: () => pdeathsigSupport().python,
    node: process.execPath,
    unit: () => (runtimeDir ? { installationId, runtimeDir } : null),
    author: () => codeAuthor(db),
    run: realRunTool,
    door: createPackageDoor({ net: NODE_DEPS, ownHosts: ownHostsOf(config) }),
    personHome: homedir(),
    configDir: process.env.CLAUDE_CONFIG_DIR,
  })
  return {
    ...boxes,
    async cleanUp() {
      forbidden.push(...(await forbiddenForms(rootPolicyFor(config))))
      void test()
      await boxes.cleanUp()
    },
  }
}
