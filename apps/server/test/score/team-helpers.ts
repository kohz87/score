import type { AgentDetail } from '@score/contract'
import type { ScoreDb } from '../../src/db/index.ts'
import type { Orchestrator } from '../../src/domain/orchestration/executor.ts'
import { scoreAgentDetails } from '../../src/domain/score-agents/detail.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { FakeProvider, type FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { createGate } from '../../src/runtimes/score/gate.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { createTeamTools } from '../../src/runtimes/score/team-tools.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { createAskPerson } from '../../src/runtimes/score/tools/ask-person.ts'
import { createOwnTools } from '../../src/runtimes/score/tools/own-tools.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import type { ToolRunner } from '../../src/runtimes/score/tools/types.ts'
import type { ScoreEngineDeps } from '../../src/runtimes/score/engine.ts'
import type { Clock, ModelRequest, ProviderFor } from '../../src/runtimes/score/types.ts'
import { engineOn, realClock, USAGE } from './engine-helpers.ts'
import { placeOf } from '../../src/start-server-score-tools.ts'

// Score's own engine with the tools of a team member: the real loop, gate, place, team tools and database. Only the model and the
// sandbox are made up.

/** What the model says to a request; `input` is the text of the turn. It may take its time. */
export type Script = (request: ModelRequest, input: string) => readonly FakeStep[]

/** One reply: a text, and the tools it calls by the names a model sees. */
export const reply = (text: string, ...calls: [name: string, args: object][]): FakeStep[] => [
  { event: { kind: 'text', text } },
  {
    event: {
      kind: 'finish',
      reason: calls.length ? 'tool_calls' : 'stop',
      calls: calls.map(([name, args], i) => ({ callId: `call-${i + 1}`, name, args })),
      ...{ usage: USAGE, state: null },
    },
  },
]
/** The answers of the tools called since the turn began. */
export const answersIn = ({ messages }: ModelRequest): string[] =>
  messages
    .slice(messages.findLastIndex((message) => message.role === 'user') + 1)
    .flatMap(({ parts }) =>
      parts.flatMap((part) => (part.kind === 'tool_result' ? [part.text] : [])),
    )
export const inputOf = ({ messages }: ModelRequest): string =>
  (messages.findLast((message) => message.role === 'user')?.parts ?? [])
    .map((part) => (part.kind === 'text' ? part.text : ''))
    .join('\n')

export interface TeamEngineOptions {
  script?: Script
  provider?: ProviderFor
  shell?: ToolRunner['run']
  clock?: Clock
  /** What else the engine is made with. */
  engine?: Partial<ScoreEngineDeps>
}

export function teamEngine(
  { db, ingest }: { db: ScoreDb; ingest: Ingest },
  options: TeamEngineOptions & { orchestrator(this: void): Pick<Orchestrator, 'handleTool'> },
) {
  const { clock = realClock } = options
  const requests: ModelRequest[] = []
  const errors: unknown[] = []
  /** Every capability a turn began with. */
  const capabilities: { runId: string; capability: string }[] = []
  const onError = (error: unknown) => void errors.push(error)
  const team = createTeamTools({
    ...{ db, clock, orchestrator: options.orchestrator, onError },
    ...{ toolText: (bytes) => toolText(bytes, redactKeys), vault: () => undefined },
  })
  const never: ToolRunner = { run: () => Promise.reject(new Error('Not in this test')) }
  const shell: ToolRunner = {
    run:
      options.shell ?? ((allowed) => (take(allowed), Promise.resolve({ state: 'ok', text: '' }))),
  }
  const provider = new FakeProvider(
    options.script &&
      ((request) => {
        requests.push(structuredClone({ ...request, signal: null }) as never)
        return options.script!(request, inputOf(request))
      }),
  )
  const { engine } = engineOn(
    { db, ingest },
    {
      ...{ runTurn, onError, clock, provider: options.provider ?? (() => provider) },
      agents: async (): Promise<AgentDetail[]> =>
        db.read((sqlite) => scoreAgentDetails(sqlite, () => 'Example')),
      tools(hooks) {
        const common = { db, ingest, clock, onError, ...hooks }
        const gate = createGate({ ...common, placeOf, ownRight: team.ownRight })
        const askPerson = createAskPerson(common)
        // Enough for a question to the person; no knowledge, boards or apps.
        const own = createOwnTools({
          handlers: {
            ...{ db, ingest, clock: clock.now, access: new McpAccessStore(db, clock.now) },
            port: { taskAction: () => Promise.reject(new Error('Not in this test')) },
          },
          ...{ askPerson, onError, toolText: (bytes) => toolText(bytes, redactKeys) },
        })
        return {
          gate,
          runners: {
            ...{ shell, read_file: never, search_files: never, write_file: never },
            ...{ edit_file: never, web_fetch: never, mcp: never, own, browser: never },
            desktop: never,
          },
          ownRunners: team.ownRunners,
          leadBegan(turn) {
            capabilities.push(turn)
            team.leadBegan(turn)
          },
          runEnded: team.runEnded,
          placeOf,
          facts: (run) => ({
            hasWorkspace: run.place.folder !== '',
            ...{ sandboxReady: true, webFetch: false, mcp: [] },
            own: team.ownSpecs(db.sqlite, run),
          }),
          answerQuestion: (req) => Promise.resolve(askPerson.answered(req)),
          stopSandboxes: () => Promise.resolve('stopped' as const),
          cleanUp: () => Promise.resolve(),
        }
      },
      ...options.engine,
    },
  )
  return { engine, team, requests, errors, capabilities }
}
