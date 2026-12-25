import type { ScoreDb } from '../../src/db/index.ts'
import { insertProvider } from '../../src/domain/model-providers.ts'
import type { Orchestrator } from '../../src/domain/orchestration/executor.ts'
import { patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import { isIdTaken } from '../../src/engines/engine-of.ts'
import { enginePort, type EnginePort, type ScoreEngine } from '../../src/engines/registry.ts'
import type { ServerPort } from '../../src/engines/port.ts'
import { TEAM_PROVIDER } from '../../src/fake/example-agents.ts'
import { exampleMembers, makeMember } from '../../src/fake/members.ts'
import { fakePort } from '../../src/fake/port.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { buildScoreWork, type ScoreWork } from '../../src/start-server-work.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import {
  ModelError,
  type Clock,
  type ModelEvent,
  type ModelProvider,
  type ModelRequest,
  type Usage,
} from '../../src/runtimes/score/types.ts'
import type { ToolRunner } from '../../src/runtimes/score/tools/types.ts'
import { realClock } from '../score/engine-helpers.ts'
import { answersIn, teamEngine } from '../score/team-helpers.ts'
import { schedulerStart, type FakeScheduler } from './fake-scheduler.ts'
import type { Begun, Played } from './scripted-lead.ts'

// The team of fake mode (`lead`, `builder`, `reviewer`, `designer`) on Score's own engine, for tests that need a server with a
// team, or an agent that answers: the real engine, loop, gate and stores, and no Hermes. Only the model is made up.

export const ANSWER = 'I have reviewed the room context. The work is ready for the next step.'
const USED: Usage = {
  ...{ input: 1200, cachedInput: 0, cacheWrite: 0, output: 240, reasoning: 0, reportedUsd: null },
}
/** What the reply of the made-up model costs. */
export const REPLY_USD = 0.0042

export interface TeamOptions {
  db: ScoreDb
  ingest: Ingest
  /** The test's own clock. Left out: real time, and then nobody takes any to answer. */
  scheduler?: FakeScheduler
  /** What an agent says to an input. */
  reply?: (turn: { agentId: string; input: string }) => string
  /** How a turn goes; undefined: it says its reply. */
  play?: (turn: Begun) => Promise<Played | undefined>
  orchestrator?: () => Pick<Orchestrator, 'handleTool'>
  frozen?: () => string | null
  /** What a command answers. */
  shell?: ToolRunner['run']
  /** Instead of what a port without Hermes says. */
  port?: Partial<ServerPort>
}

export interface TestTeam {
  port: EnginePort
  /** Where the turns of the team go: a test that watches or breaks a start or a Stop does it here. */
  engine: ScoreEngine
  /** Its tasks and repeating jobs. They are made and changed; none starts by itself before the test calls `work.start(app)`. */
  work: ScoreWork
  /** What went wrong in the engine. */
  errors: unknown[]
}

const untilStopped = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    const stop = () => reject(signal.reason as Error)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })

/** A turn begins to write after 400 ms, 24 characters each 150 ms, and is over after a second at the earliest. */
const BEGINS_MS = 250
const FIRST_MS = 150
const PIECE_MS = 150
const SHORTEST_MS = 1000

/** Without the example month of `makeFakeTeam`: a test counts its own runs. Whoever is there stays. */
function makeTeam(db: ScoreDb, at: string): void {
  db.tx((sqlite) => {
    insertProvider(
      sqlite,
      {
        ...{ id: TEAM_PROVIDER, kind: 'openai-compatible', label: 'Demo', local: false },
        ...{ baseUrl: 'https://models.invalid/v1', pricing: 'person' },
      },
      at,
    )
    for (const member of exampleMembers())
      if (!isIdTaken(sqlite, member.id)) makeMember(sqlite, member, at)
  })
}

/** The folder that an agent of the team works in, or none. */
export const setFolder = (db: ScoreDb, agentId: string, workspace: string | null): void =>
  db.tx((sqlite) =>
    patchScoreAgent(sqlite, agentId, { workspace }, new Date(schedulerStart).toISOString()),
  )

export function scoreTeam(options: TeamOptions): TestTeam {
  const { db, ingest, scheduler } = options
  const clock: Clock = scheduler ?? realClock
  /** How long the model takes. Only its own time is left out: the limits of a turn stay real. */
  const takes = async (ms: number, signal: AbortSignal): Promise<void> =>
    scheduler ? scheduler.sleep(ms, signal) : signal.throwIfAborted()
  makeTeam(db, new Date(clock.now()).toISOString())
  const begun = new Map<string, Begun>()

  /** What the turns that wait for the answers of their tools go on with. */
  const calling = new Map<string, (answers: string[]) => string>()

  async function* speak(turn: Begun, request: ModelRequest): AsyncGenerator<ModelEvent> {
    const { signal } = request
    const started = clock.now()
    await takes(BEGINS_MS, signal)
    const goOn = calling.get(turn.runId)
    const played = goOn
      ? { text: goOn(answersIn(request)) }
      : await Promise.race([options.play?.(turn), untilStopped(signal)])
    if (played && 'calls' in played) {
      calling.set(turn.runId, played.say)
      if (played.thinking) yield { kind: 'thinking', text: played.thinking }
      const calls = played.calls.map(([name, args], i) => ({ callId: `call-${i + 1}`, name, args }))
      yield { kind: 'finish', reason: 'tool_calls', calls, usage: USED, state: null }
      return
    }
    if (played && 'hold' in played) await untilStopped(signal)
    if (played && 'lose' in played) {
      // A command of it that isn't known to have ended: then Stop is no proof (RT.R3-15).
      db.sqlite
        .prepare(
          `INSERT INTO score_sandboxes (id, run_id, agent_id, kind, created_at)
           VALUES (?, ?, ?, 'local', ?)`,
        )
        .run(`lost-${turn.runId}`, turn.runId, turn.agentId, new Date(clock.now()).toISOString())
      void team.engine.stopRun(turn)
      await untilStopped(signal)
    }
    const said = played && 'text' in played ? played.text : undefined
    const text = said ?? options.reply?.(turn) ?? ANSWER
    await takes(FIRST_MS, signal)
    for (const piece of text.match(/.{1,24}/gs) ?? []) {
      yield { kind: 'text', text: piece }
      await takes(PIECE_MS, signal)
    }
    await takes(Math.max(0, started + SHORTEST_MS - clock.now()), signal)
    if (played && 'fail' in played) throw new ModelError('bad_request', { status: 400 })
    yield { kind: 'finish', reason: 'stop', calls: [], usage: USED, state: null }
  }
  const providerOf = (runId: string): ModelProvider => ({
    stream: (request) => speak(begun.get(runId)!, request),
    listModels: () => Promise.resolve([]),
  })

  const team = teamEngine(
    { db, ingest },
    {
      clock,
      orchestrator:
        options.orchestrator ?? (() => Promise.reject(new Error('No job here')) as never),
      provider: () => providerOf('nobody'),
      ...(options.shell ? { shell: options.shell } : {}),
      engine: {
        frozen: options.frozen ?? (() => null),
        priceCall: ({ usage }) =>
          usage ? { kind: 'reported', usd: REPLY_USD, priceVersion: null } : { kind: 'unknown' },
        runTurn(spec, parts) {
          const { runId, turnId, input } = spec
          const row = db.sqlite.prepare('SELECT profile FROM runs WHERE id = ?').get(runId)
          const capability = team.capabilities.find((lead) => lead.runId === runId)?.capability
          begun.set(runId, { runId, turnId, input, capability, agentId: String(row!['profile']) })
          return runTurn(spec, { ...parts, provider: () => providerOf(runId) })
        },
      },
    },
  )
  const raw: ServerPort = {
    ...fakePort(db, options.frozen ?? (() => null)),
    ...options.port,
    // The members that a server asks at its start and its end.
    start: () => team.engine.recover(),
    async stop() {
      await work.close()
      await team.engine.close()
    },
  }
  const guarded = enginePort({ port: raw, db, score: team.engine })
  const work = buildScoreWork({
    ...{ db, ingest, guarded, provider: () => providerOf('nobody'), clock: () => clock.now() },
    ...{ source: { jobs: () => Promise.resolve([]) }, every: null },
    onError: (error) => void team.errors.push(error),
  })
  const port = enginePort({ port: guarded, own: work.own })
  return { port, engine: team.engine, work, errors: team.errors }
}
