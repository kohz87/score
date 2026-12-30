import type { ApprovalChoice } from '@score/contract'
import { expect } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { createGate } from '../../src/runtimes/score/gate.ts'
import type { OwnRight } from '../../src/runtimes/score/gate-facts.ts'
import type { ScoreEngineDeps } from '../../src/runtimes/score/engine.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { delegateRight } from '../../src/runtimes/score/sub-agents/delegate.ts'
import { createHelpers } from '../../src/runtimes/score/sub-agents/helpers.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
import {
  ASK_PERSON,
  createAskPerson,
  type AskPerson,
} from '../../src/runtimes/score/tools/ask-person.ts'
import { ownRight } from '../../src/runtimes/score/tools/own-tools.ts'
import type { ToolResult, ToolRunner } from '../../src/runtimes/score/tools/types.ts'
import type { ToolFacts } from '../../src/runtimes/score/tool-specs.ts'
import type { EngineTools } from '../../src/runtimes/score/turn-tools.ts'
import type { ModelRequest, PriceCall, ToolCall } from '../../src/runtimes/score/types.ts'
import { AT, copyOf, engineOn, rows, runRow, turnFor, USAGE } from './engine-helpers.ts'
import { DOCKER, gateOn, MCP, tick } from './gate-helpers.ts'
import { FakeClock } from './loop-helpers.ts'

// The real loop, engine, gate and database; only the model, the clock and the sandbox are made up. The sandbox writes down
// what it starts and ends. Its first word says what a command does.

/** What the world outside of the database saw, in order. */
export type Seen =
  | { what: 'request'; runId: string; request: ModelRequest }
  | { what: 'start' | 'end'; runId: string; id: string; command: string }
  | { what: 'stop'; runId: string }

export const shell = (command: string, callId = `v-${command}`): ToolCall => ({
  callId,
  name: 'shell',
  args: { command },
})
export const step = (text: string, ...calls: ToolCall[]): FakeStep[] => [
  ...(text === '' ? [] : [{ event: { kind: 'text', text } } as const]),
  {
    event: {
      kind: 'finish',
      reason: calls.length ? 'tool_calls' : 'stop',
      ...{ calls, usage: USAGE, state: null },
    },
  },
]
export const FACTS: ToolFacts = {
  ...{ hasWorkspace: true, sandboxReady: true, webFetch: true, own: [] },
  mcp: [{ ...MCP, label: 'Files', description: 'Lists', parameters: { type: 'object' } }],
}

/** As `engineOn` prices a call. */
const FLAT_PRICE: PriceCall = ({ usage }) =>
  usage ? { kind: 'reported', usd: 0.25, priceVersion: null } : { kind: 'unknown' }
/** The tools that the facts of a test offer are allowed. */
const HELPER_RIGHT: OwnRight = (_, __, name) => delegateRight(name) ?? 'allowed'

const ASK_SPEC = {
  name: ASK_PERSON.name,
  description: ASK_PERSON.description,
  parameters: { type: 'object' as const },
}

export interface WorldOptions {
  made?: { db: ScoreDb; ingest: Ingest }
  /** The n-th request of the whole world, from 1. */
  script: (n: number, request: ModelRequest) => readonly FakeStep[]
  /** Called wherever something was stored or happened outside: a crash can fall there. */
  point?: () => void
  facts?: ToolFacts
  parts?: Partial<EngineTools>
  engine?: Partial<ScoreEngineDeps>
  /** The sandbox can't be reached: nothing is known to be gone. */
  daemonDown?: () => boolean
  /** What a command of this kind answers. */
  output?: (command: string) => ToolResult
  /** Tools other than the shell go on until they are told to stop. */
  slowTools?: boolean
  /** With the real `ask_person`, on the engine's own places. */
  askPerson?: boolean
  /** With `delegate`. */
  helpers?: boolean
}

export function toolsWorld(options: WorldOptions) {
  const { point = () => undefined, daemonDown = () => false } = options
  const { db, ingest } = options.made ?? copyOf()
  const clock = new FakeClock()
  clock.time = Date.parse(AT)
  const seen: Seen[] = []
  const wrong: string[] = []
  const open = new Map<string, Promise<unknown>>()
  /** Ends the `deaf` commands of a run, which don't hear their signal. */
  const kills = new Map<string, () => void>()

  // Everything the engine stores goes through these two.
  const watchedDb = new Proxy(db, {
    get(target, name) {
      const value = Reflect.get(target, name) as unknown
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        const answer = Reflect.apply(value, target, args) as unknown
        if (name === 'tx' || name === 'durableTx') point()
        return answer
      }
    },
  })
  const watchedIngest: Ingest = {
    ...ingest,
    async submit(observation) {
      const answer = await ingest.submit(observation)
      point()
      return answer
    },
  }

  const gone = (runId?: string) => {
    if (daemonDown()) return
    db.sqlite
      .prepare(
        'UPDATE score_sandboxes SET gone_at = ? WHERE gone_at IS NULL AND run_id = COALESCE(?, run_id)',
      )
      .run(AT, runId ?? null)
  }
  const work = async (command: string, signal: AbortSignal, runId: string): Promise<ToolResult> => {
    // Not even the end of its sandbox brings an answer.
    if (command.startsWith('stuck')) return new Promise(() => undefined)
    if (command.startsWith('deaf'))
      return new Promise((resolve) =>
        kills.set(runId, () => resolve({ state: 'error', text: 'Killed.' })),
      )
    if (command.startsWith('boom')) throw new Error(`the sandbox broke at ${command}`)
    if (command.startsWith('wait')) await tick(4)
    if (command.startsWith('hang') && !signal.aborted)
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    if (signal.aborted) return { state: 'error', text: 'Stopped.' }
    return options.output?.(command) ?? { state: 'ok', text: `did ${command}` }
  }
  const runner: ToolRunner = {
    async run(allowed, signal) {
      const call = take(allowed)
      const { requestId: id, runId, agentId } = allowed
      const command =
        call.tool === 'shell' ? call.command : options.slowTools ? `hang ${call.tool}` : call.tool
      const row = rows(db, 'SELECT state FROM score_tool_runs WHERE request_id = ?', id)
      if (row[0]?.['state'] !== 'started') wrong.push(`${id} started without its row`)
      if ([...open.keys()].some((other) => laneOf(other) === laneOf(id)))
        wrong.push(`${id} started beside another tool`)
      db.sqlite
        .prepare(
          `INSERT INTO score_sandboxes (id, run_id, agent_id, kind, container_id, created_at)
           VALUES (?, ?, ?, 'docker', ?, ?)`,
        )
        .run(id, runId, agentId, `box-${id}`, AT)
      seen.push({ what: 'start', runId, id, command })
      point()
      const working = work(command, signal, runId)
      if (!command.startsWith('stuck')) open.set(id, working)
      try {
        return await working
      } finally {
        open.delete(id)
        if (!daemonDown())
          db.sqlite.prepare('UPDATE score_sandboxes SET gone_at = ? WHERE id = ?').run(AT, id)
        seen.push({ what: 'end', runId, id, command })
        point()
      }
    },
  }

  /** Whose tools run one at a time: the turn's, or those of one of its helpers. */
  const laneOf = (id: string): string => {
    const [runId = '', n = ''] = id.split(':')
    const asked = `SELECT session_id FROM score_entries WHERE role = 'assistant' AND run_id = ? AND step = ${Number(n)}`
    return `${runId}:${String(rows(db, asked, runId)[0]?.['session_id'])}`
  }
  let gateWorld!: ReturnType<typeof gateOn>
  let asking!: AskPerson
  const helpers = options.helpers
    ? createHelpers({
        ...{ db: watchedDb, ingest: watchedIngest, clock, priceCall: FLAT_PRICE },
        onError: (error) => helperErrors.push(error),
      })
    : null
  const helperErrors: unknown[] = []
  const tools: ScoreEngineDeps['tools'] = (hooks) => {
    const shared = { db: watchedDb, ingest: watchedIngest, clock, ...hooks }
    gateWorld = gateOn(shared, {
      ...{ clock, ...hooks },
      ...(options.askPerson ? { ownRight } : {}),
      ...(helpers ? { ownRight: HELPER_RIGHT } : {}),
    })
    asking = createAskPerson({ ...shared, onError: (error) => wrong.push(String(error)) })
    const question: ToolRunner = {
      run(allowed, signal) {
        const { args } = take(allowed) as unknown as { args: { question: string } }
        const { agentId, runId, requestId } = allowed
        return asking.ask({ agentId, runId, requestId, assertOpen: () => undefined }, args, signal)
      },
    }
    const parts: EngineTools = {
      gate: gateWorld.gate,
      webSearch: () => runner,
      runners: {
        ...{ shell: runner, read_file: runner, search_files: runner, write_file: runner },
        ...{ edit_file: runner, web_fetch: runner, mcp: runner, own: runner, browser: runner },
        desktop: runner,
      },
      placeOf: () => DOCKER,
      facts: () => options.facts ?? (options.askPerson ? { ...FACTS, own: [ASK_SPEC] } : FACTS),
      ...(options.askPerson ? { ownRunners: new Map([[ASK_PERSON.name, question]]) } : {}),
      async stopSandboxes(runId) {
        kills.get(runId)?.()
        await Promise.allSettled(
          [...open].filter(([id]) => id.startsWith(`${runId}:`)).map(([, end]) => end),
        )
        gone(runId)
        const left = 'SELECT 1 FROM score_sandboxes WHERE gone_at IS NULL AND run_id = ?'
        return rows(db, left, runId).length > 0 ? 'unconfirmed' : 'stopped'
      },
      cleanUp: () => Promise.resolve(gone()),
      ...options.parts,
    }
    if (!helpers) return parts
    const { errors } = gateWorld
    return helpers.join(parts, (own) =>
      createGate({
        ...{ ...shared, placeOf: () => DOCKER, ownRight: HELPER_RIGHT },
        ...{ onError: (error) => errors.push(error), ...own },
      }),
    )
  }
  const made = engineOn(
    { db: watchedDb, ingest: watchedIngest },
    {
      ...{ runTurn: helpers?.runTurn ?? runTurn, clock, tools },
      scripts: (request, n) => {
        const runId = String(
          rows(
            db,
            "SELECT run_id FROM model_calls WHERE outcome = 'started' ORDER BY started_at DESC",
          )[0]?.['run_id'],
        )
        seen.push({ what: 'request', runId, request })
        point()
        return options.script(n, request)
      },
      ...options.engine,
    },
  )
  const { engine, errors, provider } = made
  // The person's answer takes the way of every engine's: the outbox, and then the engine.
  gateWorld.engine.deliver = (req) => engine.deliverDecision(req)

  const status = (runId: string) => String(runRow(db, runId)['status'])
  const isOver = (runId: string) => !['running', 'waiting_for_approval'].includes(status(runId))
  const until = async (when: () => boolean, what = 'this') => {
    for (let i = 0; i < 600; i += 1) {
      if (when()) return
      await tick(1)
    }
    throw new Error(`Waited in vain for ${what}`)
  }
  return {
    ...{
      db,
      ingest,
      clock,
      engine,
      errors,
      helperErrors,
      provider,
      seen,
      wrong,
      status,
      isOver,
      until,
    },
    gate: gateWorld,
    asking,
    start: async (agentId = 'builder', input = 'hello') =>
      (await engine.startRun(turnFor(db, agentId, input))).runId,
    stop(runId: string, agentId = 'builder') {
      seen.push({ what: 'stop', runId })
      return engine.stopRun({ agentId, runId })
    },
    pending: (runId?: string) =>
      rows(db, "SELECT id, run_id FROM approvals WHERE status = 'pending' ORDER BY rowid").filter(
        (row) => runId === undefined || row['run_id'] === runId,
      ),
    /** Waits for a card of the run and answers it. */
    async answer(runId: string, choice: ApprovalChoice) {
      const card = () => this.pending(runId).at(-1)
      await until(() => card() !== undefined, 'a card')
      expect(await gateWorld.decide(String(card()!['id']), choice)).toBe(true)
      await gateWorld.outbox.runOnce()
    },
    over: (runId: string) => until(() => isOver(runId), 'the end of the run'),
    starts: () => seen.flatMap((each) => (each.what === 'start' ? [each.command] : [])),
  }
}
export type ToolsWorld = ReturnType<typeof toolsWorld>

/** 13 #8, on what the loop really sent: right after its calls come their results, one each, in order. */
export function wellFormed({ messages }: ModelRequest): void {
  const waiting: string[] = []
  for (const { role, parts } of messages) {
    if (role !== 'tool') expect(waiting).toEqual([])
    for (const part of parts) {
      if (part.kind === 'tool_call') waiting.push(part.callId)
      if (part.kind === 'tool_result') expect(part.callId).toBe(waiting.shift())
    }
  }
  expect(waiting).toEqual([])
  expect(messages.at(-1)!.role).not.toBe('assistant')
}

/** What must hold for everything that was seen, whatever happened. */
export function checkSeen(seen: readonly Seen[], wrong: readonly string[]): void {
  expect(wrong).toEqual([])
  const started = new Map<string, string[]>()
  const stopped = new Set<string>()
  for (const each of seen) {
    if (each.what === 'stop') stopped.add(each.runId)
    const own = started.get(each.runId) ?? []
    if (each.what === 'start') {
      expect(stopped.has(each.runId)).toBe(false)
      const at = (id: string) =>
        id
          .split(':')
          .slice(1)
          .reduce((sum, n) => sum * 100 + Number(n), 0)
      // In order, so none twice.
      if (own.length > 0) expect(at(each.id)).toBeGreaterThan(at(own.at(-1)!))
      started.set(each.runId, [...own, each.id])
    }
    if (each.what === 'request') {
      expect(stopped.has(each.runId)).toBe(false)
      wellFormed(each.request)
      // A step is never asked again once a tool of it ran: every request knows what all of them answered.
      const asked = each.request.messages.findLastIndex((message) => message.role === 'user')
      const results = each.request.messages
        .slice(asked)
        .flatMap(({ parts }) => parts.filter((part) => part.kind === 'tool_result'))
      expect(results.length).toBeGreaterThanOrEqual(own.length)
    }
  }
}

/** Nothing of a run that is over is left open anywhere. */
export function nothingOpen(db: ScoreDb): void {
  for (const sql of [
    "SELECT 1 FROM runs WHERE status IN ('queued', 'running', 'waiting_for_approval')",
    "SELECT 1 FROM score_tool_runs WHERE state = 'started'",
    "SELECT 1 FROM tool_calls WHERE status = 'running'",
    "SELECT 1 FROM approvals WHERE status = 'pending'",
    "SELECT 1 FROM model_calls WHERE outcome = 'started'",
    'SELECT 1 FROM messages WHERE streaming = 1',
  ])
    expect(rows(db, sql), sql).toEqual([])
}
