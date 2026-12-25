import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import type { StopOutcome } from '../../domain/engine/stop-outcome.ts'
import type { ScoreEngine } from '../../engines/registry.ts'
import { redactKeys } from '../../redact-keys.ts'
import { redactBounded, withoutCutSecret } from '../../redact.ts'
import type { Gate, GateDeps, GateRun } from './gate.ts'
import { toolSpecs, type ToolFacts } from './tool-specs.ts'
import { countRefusals, runStep, type ToolDeps } from './tool-step.ts'
import { take } from './tools/allowed.ts'
import type { McpToolName } from './tools/names.ts'
import type { ToolRunner } from './tools/types.ts'
import type { WorkspaceRules } from './tools/workspace-rules.ts'
import { callsWithoutKeys } from './transcript.ts'
import type { ClosableTurnStore, PaidSearches } from './turn-store.ts'
import type { Entry, OfferedTools, TurnSpec, TurnTools } from './types.ts'

// The tools of one turn: what the loop offers a model and runs, made from the parts that RT.R3-15 joins.

/** A turn as its tools know it. */
export type ToolRun = Omit<GateRun, 'table'> & { runId: string; turnId: string }

/** Everything about tools that the engine doesn't make itself. */
export interface EngineTools {
  gate: Gate
  runners: Omit<ToolDeps['runners'], 'web_search'>
  /** The runner of `web_search`, which pays with the calls of the turn or the helper that asks. Left out: none. */
  webSearch?: ((paid: PaidSearches) => ToolRunner) | undefined
  /** Hand-offs and leading (`team-tools.ts`). */
  ownRunners?: ToolDeps['ownRunners']
  /** Also handed to the gate: where the agent works, by its settings. */
  placeOf: GateDeps['placeOf']
  /** What the agent can use now. Asked before each model call, so it only reads. */
  facts(run: ToolRun): ToolFacts
  /** At the start of a turn: lists the tools of outside servers again when that was long ago. */
  prepare?(run: ToolRun, signal: AbortSignal): Promise<void>
  /** AGENTS.md of the workspace, with the gate's permission for exactly that. */
  readRules?(run: ToolRun, signal: AbortSignal): Promise<WorkspaceRules>
  /** Tools that didn't fit into the request. */
  leftOut?(run: ToolRun, names: readonly McpToolName[]): void
  /** Ends every sandbox of the run, whatever kind. `stopped` only when each is known to be gone. */
  stopSandboxes(runId: string): Promise<Extract<StopOutcome, 'stopped' | 'unconfirmed'>>
  /** What an earlier server left. It has a limit of its own, so a daemon that hangs doesn't hold the start up. */
  cleanUp(): Promise<unknown>
  /** The question tool of RT.R3-10. */
  answerQuestion?: ScoreEngine['answerQuestion']
  /** The turn leads a job: its capability is kept in memory until `runEnded`. Without this no Score agent can lead. */
  leadBegan?(turn: { runId: string; agentId: string; capability: string }): void
  /** A run is over: what was kept in memory for it can go. */
  runEnded?(runId: string): void
  /** The server ends and every run is over: no more tries to remove a sandbox. */
  close?(): void
}
/** The engine's side of waiting for a person, for the gate and for the question tool. */
export type WaitHooks = Pick<GateDeps, 'paused' | 'resume'>

/** What the person said about one call. An answer that ran out, or was closed, is nobody's "no". */
const answerTo =
  (sqlite: DatabaseSync, { agentId, runId }: ToolRun) =>
  (requestId: string): 'yes' | 'no' | null => {
    // The last card counts: a connector's server may have asked after Score did.
    const row = sqlite
      .prepare(
        `SELECT decision_choice AS choice FROM approvals
         WHERE profile = ?1 AND session_key = ?2 AND origin = 'score-agent' AND decision_by = 'you' AND decision_choice IS NOT NULL
           AND (request_id = ?3 OR id IN (SELECT approval_id FROM approval_list_calls WHERE request_id = ?3 AND listed = 1))
         ORDER BY decided_at DESC, rowid DESC LIMIT 1`,
      )
      .get(agentId, runId, requestId)
    return row ? (row['choice'] === 'deny' ? 'no' : 'yes') : null
  }

/** A tool's own error for the server's log: it may repeat what the tool was given. */
export const withoutSecrets = (error: unknown): Error =>
  new Error(
    `A tool failed: ${redactBounded(error instanceof Error ? error.message : String(error), 2000)}`,
  )

/** The gate refuses these calls before it. */
const NO_SEARCH: ToolRunner = {
  run(allowed) {
    take(allowed)
    return Promise.resolve({ state: 'error', text: 'Web search is off.' })
  },
}

export function turnTools(
  parts: EngineTools,
  deps: { db: ScoreDb; onError(this: void, error: unknown): void },
  run: ToolRun,
  store: Pick<ClosableTurnStore, 'toolStarted' | 'toolDone'> & PaidSearches,
  /** Told by the engine when the run begins to wait for a person, and when that is over. */
  onWaiting: (told: ((on: boolean) => void) | null) => void,
): TurnTools {
  const runners = { ...parts.runners, web_search: parts.webSearch?.(store) ?? NO_SEARCH }
  const refusals = countRefusals(answerTo(deps.db.sqlite, run))
  let toldLeftOut = false
  return {
    offer(model): OfferedTools {
      const pictures = model?.pictures === true
      const { specs, table, leftOut } = toolSpecs({ ...parts.facts(run), pictures })
      if (leftOut.length > 0 && !toldLeftOut) {
        toldLeftOut = true
        parts.leftOut?.(run, leftOut)
      }
      return {
        specs,
        async run({ n, text, calls, signal, waiting }) {
          const { runId, turnId, ...where } = run
          const kept = callsWithoutKeys(calls)
          const started = new Set<string>()
          const results: { call: number; entry: Entry }[] = []
          // The gate gets the arguments themselves, also those that couldn't be read: a copy of them would be plain data.
          const asked = calls.map(({ callId, name, args }, index) => {
            const requestId = `${runId}:${n}:${index + 1}`
            return { requestId, runId, step: n, call: index + 1, name, args, callId }
          })
          onWaiting(waiting)
          try {
            const end = await runStep(
              asked,
              {
                gate: parts.gate,
                run: { ...where, table },
                runners,
                ownRunners: parts.ownRunners,
                refusals,
                onError: (error) => deps.onError(withoutSecrets(error)),
                results: {
                  async started(call, checked) {
                    started.add(call.requestId)
                    await store.toolStarted(call, checked)
                  },
                  async done(call, result) {
                    const { callId } = asked[call.call - 1]!
                    await store.toolDone({ ...call, callId }, result)
                    const stored = {
                      callId: kept[call.call - 1]!.callId,
                      ok: result.state === 'ok',
                      text: redactKeys(result.text),
                      ...(result.picture && { picture: result.picture.mediaId }),
                    }
                    const entry: Entry = {
                      seq: 0,
                      turnId,
                      role: 'tool',
                      text: '',
                      results: [stored],
                    }
                    results.push({ call: call.call, entry })
                  },
                },
              },
              signal,
            )
            const reply: Entry = {
              seq: 0,
              turnId,
              role: 'assistant',
              text: redactKeys(withoutCutSecret(text)),
              calls: kept.map((call, index) => ({
                ...call,
                started: started.has(asked[index]!.requestId),
              })),
            }
            // Calls of one connector's tool may end in another order than they were made in.
            results.sort((a, b) => a.call - b.call)
            return { end, entries: [reply, ...results.map(({ entry }) => entry)] }
          } finally {
            onWaiting(null)
          }
        },
      }
    },
  }
}

/** What the system text says about the workspace. A turn goes on without it: it is help, not a right. */
export async function workspaceTexts(
  parts: EngineTools,
  run: ToolRun,
  signal: AbortSignal,
  onError: (error: unknown) => void,
): Promise<Pick<TurnSpec, 'workspace' | 'rules' | 'asksAtOnce'>> {
  const trying = async <T>(work: Promise<T> | undefined): Promise<T | undefined> => {
    try {
      return await work
    } catch (error) {
      if (!signal.aborted) onError(withoutSecrets(error))
      return undefined
    }
  }
  await trying(parts.prepare?.(run, signal))
  const { hasWorkspace, sandboxReady, mcp } = parts.facts(run)
  const asks = mcp.some((tool) => tool.asks) ? { asksAtOnce: true } : {}
  if (!hasWorkspace || !sandboxReady || signal.aborted) return asks
  const rules = parts.readRules && (await trying(parts.readRules(run, signal)))
  const unread = { text: null, problem: "The workspace rules couldn't be read." }
  return {
    ...asks,
    workspace: { network: run.place.network },
    rules: rules ?? (parts.readRules ? unread : null),
  }
}
