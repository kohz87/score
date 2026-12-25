import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { mostOf } from '../../../apps/ask-limit.ts'
import { agentAdmits } from '../../../domain/agent-lifecycle.ts'
import { runDraft } from '../../../domain/engine/run-records.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { requestTokens, specBytes } from '../context.ts'
import type { ScoreEngineDeps } from '../engine.ts'
import { finishRun, type RunEnd } from '../finish.ts'
import { turnWith } from '../loop.ts'
import type { Places } from '../places.ts'
import { toolSpecs, type McpTool, type ToolFacts } from '../tool-specs.ts'
import { turnTools, withoutSecrets, type EngineTools, type ToolRun } from '../turn-tools.ts'
import { createTurnStore, type ClosableTurnStore } from '../turn-store.ts'
import type { CheckedCall } from '../tools/types.ts'
import { TurnError, type ModelProvider, type TurnSpec } from '../types.ts'
import { readingFacts } from './only-reads.ts'
import { forgetLook, lookPlace } from './rows.ts'

// A turn that nobody watches (RT.U5-1, step C). It has a run of its own, so that every paid call belongs to one, and a session
// of its own that begins empty and is thrown away; no message, so nothing that counts turns or shows chats sees it. It reaches
// the tools through the same gate as every turn, which lets it only read. What comes out is a text; what counts of it is for
// whoever asked.

export const LOOK_LIMITS = { turnMs: 5 * 60_000, turnCalls: 12 } as const
/** Enough for five suggestions with their texts, and for what a model thinks before. It is what each call may cost at most. */
export const MOST_OUTPUT = 6000
const FINISH_RETRY_MS = [100, 1000, 5000]

/** What a tool answered in this turn. */
export interface LookRead {
  checked: CheckedCall
  ok: boolean
  text: string
}
export interface LookAsk {
  agentId: string
  roomId: string
  model: { providerId: string; model: string }
  system: string
  /**
   * In the write that stores the run, once its session is there: notes what kind of turn it is, and says what the model is
   * told. Null: it doesn't begin after all, and nothing is stored.
   */
  begin(this: void, sqlite: DatabaseSync, run: { runId: string; jobId: string }, now: string): string | null // prettier-ignore
  /** Right before a call is sent, in one durable write: keeps room for what it may cost. Else why it isn't sent. */
  mayCall(this: void, sqlite: DatabaseSync, call: { runId: string; mostUsd: number | null }, now: string): 'go' | 'limit' | 'stopped' // prettier-ignore
  /** Instead of a model: this one call. Its answer is in `reads`. */
  call?(this: void, facts: ToolFacts): { tool: McpTool; args: object } | null
  /** In the write that ends the run. */
  end(this: void, sqlite: DatabaseSync, end: LookEnd, now: string): DomainEventDraft[]
}
export interface LookEnd {
  runId: string
  jobId: string
  outcome: 'done' | 'limit' | 'failed' | 'stopped'
  /** What the model said last; empty unless it is `done`. */
  text: string
  reads: readonly LookRead[]
}

export interface Looks {
  /** Resolves when it has ended and that is stored. False: it didn't begin. */
  look(ask: LookAsk): Promise<boolean>
  /** Null: this isn't one of its runs. */
  stop(runId: string): Promise<void> | null
  close(): Promise<void>
}

type Deps = Pick<
  ScoreEngineDeps,
  'db' | 'ingest' | 'clock' | 'provider' | 'priceCall' | 'windowOf' | 'frozen' | 'onError'
> & { places: Pick<Places, 'take' | 'give'> }

export function createLooks(deps: Deps, parts: EngineTools | undefined): Looks {
  const { db, ingest, clock, onError } = deps
  const active = new Map<string, { abort: AbortController; done: Promise<unknown> }>()
  let closed = false

  const begin = async (ask: LookAsk, runId: string) => {
    const sessionId = `look-${randomUUID()}`
    const turnId = `look_${randomUUID()}`
    let found: { run: ToolRun; input: string } | null = null
    await ingest.submit({
      source: `score:${ask.agentId}`,
      identity: `score:${runId}:admitted`,
      apply({ sqlite, now }) {
        const place = parts?.placeOf(sqlite, ask.agentId)
        if (!place || deps.frozen() !== null || !agentAdmits(sqlite, ask.agentId)) return []
        const jobId = lookPlace(sqlite, { ...ask, sessionId }, now)
        const input = ask.begin(sqlite, { runId, jobId }, now)
        if (input === null) return []
        sqlite
          .prepare(
            `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, model, started_at, updated_at, runtime)
             VALUES (?, ?, 'score', ?, ?, 'running', ?, ?, ?, 'score')`,
          )
          .run(runId, ask.agentId, turnId, sessionId, ask.model.model, now, now)
        found = { run: { runId, turnId, agentId: ask.agentId, sessionId, jobId, place }, input }
        return [runDraft(sqlite, runId)]
      },
    })
    return found as { run: ToolRun; input: string } | null
  }

  /** Asks before each request whether it may be sent, once it is known how large it is. */
  const paying =
    (ask: LookAsk, runId: string, stop: (why: 'limit' | 'stopped') => void) =>
    (providerId: string): ModelProvider => {
      const provider = deps.provider(providerId)
      return {
        listModels: (signal) => provider.listModels(signal),
        async *stream(asked) {
          const request = {
            ...asked,
            maxOutputTokens: Math.min(asked.maxOutputTokens, MOST_OUTPUT),
          }
          const { system, messages, tools, maxOutputTokens, model } = request
          const size = requestTokens(system, messages, specBytes(tools))
          const { usd } = mostOf(deps.priceCall, { providerId, model }, size, maxOutputTokens)
          const now = new Date(clock.now()).toISOString()
          const may = db.durableTx((sqlite) => ask.mayCall(sqlite, { runId, mostUsd: usd }, now))
          if (may !== 'go') {
            stop(may)
            throw new TurnError('spend_cap')
          }
          yield* provider.stream(request)
        },
      }
    }

  const play = async (
    ask: LookAsk,
    { run, input }: { run: ToolRun; input: string },
    abort: AbortController,
    stop: (why: 'limit' | 'stopped') => void,
  ): Promise<{ end: RunEnd; text: string; reads: LookRead[] }> => {
    const { signal } = abort
    const reads: LookRead[] = []
    const plain = createTurnStore(deps, run)
    let text = ''
    const started = new Map<string, CheckedCall>()
    const store: ClosableTurnStore = {
      ...plain,
      async commitStep(n, step) {
        text = step.text
        await plain.commitStep(n, step)
      },
      async toolStarted(call, checked) {
        started.set(call.requestId, checked)
        await plain.toolStarted(call, checked)
      },
      async toolDone(call, result) {
        await plain.toolDone(call, result)
        const checked = started.get(call.requestId)
        if (checked) reads.push({ checked, ok: result.state === 'ok', text: result.text })
      },
    }
    const reading: EngineTools | null = parts
      ? {
          ...parts,
          facts: (asked) => readingFacts(db.sqlite, asked, parts.facts(asked)),
        }
      : null
    await reading?.prepare?.(run, signal)
    const tools = reading && turnTools(reading, { db, onError }, run, store, () => undefined)
    try {
      if (ask.call) {
        const facts = reading?.facts(run)
        const call = facts && ask.call(facts)
        const name = call && toolSpecs(facts).table.toModel(call.tool)
        if (tools && call && name)
          await tools.offer().run({
            ...{ n: 1, text: '', calls: [{ callId: 'look', name, args: call.args }], signal },
            waiting: () => undefined,
          })
        return { end: { status: 'completed', code: null, leftOutTurns: 0 }, text: '', reads }
      }
      const spec: TurnSpec = {
        ...{ runId: run.runId, turnId: run.turnId, input, persona: '', instructions: '' },
        targets: [{ ...ask.model, windowTokens: deps.windowOf(ask.model) }],
        ...{ effort: null, signal },
      }
      const turn = turnWith({ ...LOOK_LIMITS, system: () => ask.system })
      const provider = paying(ask, run.runId, stop)
      const end = await turn(spec, { provider, store, clock, ...(tools ? { tools } : {}) })
      return { end, text, reads }
    } finally {
      await plain.close()
    }
  }

  const finish = async (ask: LookAsk, runId: string, end: RunEnd, said: LookEnd): Promise<void> => {
    for (const wait of [...FINISH_RETRY_MS, null]) {
      try {
        // What it is for is written with its end, or neither is.
        await finishRun(
          {
            submit: (observation) =>
              ingest.submit({
                ...observation,
                apply(context) {
                  const drafts = [
                    ...observation.apply(context),
                    ...ask.end(context.sqlite, said, context.now),
                  ]
                  forgetLook(context.sqlite, runId)
                  return drafts
                },
              }),
          },
          runId,
          end,
        )
        return
      } catch (error) {
        onError(error)
        // A server that is closing waits for this: the next start ends the run.
        if (wait === null || closed) return
        await clock.sleep(wait, new AbortController().signal)
      }
    }
  }

  const work = async (ask: LookAsk, runId: string): Promise<boolean> => {
    const abort = new AbortController()
    let why: 'limit' | 'stopped' | null = null
    const stop = (reason: 'limit' | 'stopped') => {
      why ??= reason
      abort.abort(new TurnError('interrupted'))
    }
    const begun = await begin(ask, runId)
    if (!begun) return false
    let resolve: (value?: unknown) => void = () => undefined
    active.set(runId, { abort, done: new Promise((done) => (resolve = done)) })
    if (closed) abort.abort(new TurnError('interrupted'))
    try {
      let end: RunEnd = { status: 'failed', code: null, leftOutTurns: 0 }
      let text = ''
      let reads: LookRead[] = []
      try {
        ;({ end, text, reads } = await play(ask, begun, abort, stop))
      } catch (error) {
        if (error instanceof TurnError) end = { ...end, code: error.code }
        else if (!abort.signal.aborted) onError(withoutSecrets(error))
      }
      parts?.gate.close(runId)
      if (abort.signal.aborted) {
        const left =
          (await parts?.stopSandboxes(runId).catch(() => 'unconfirmed')) === 'unconfirmed'
        end = { ...end, status: 'cancelled', code: null, ...(left ? { unconfirmed: true } : {}) }
      }
      deps.places.give(runId)
      const outcome = why ?? (abort.signal.aborted ? 'stopped' : end.status === 'completed' ? 'done' : 'failed') // prettier-ignore
      const { jobId } = begun.run
      await finish(ask, runId, end, { runId, jobId, outcome, text: outcome === 'done' ? text : '', reads }) // prettier-ignore
      return true
    } finally {
      parts?.runEnded?.(runId)
      active.delete(runId)
      resolve()
    }
  }

  return {
    async look(ask) {
      if (closed) return false
      const runId = `sr_${randomUUID()}`
      if (!deps.places.take(runId)) return false
      try {
        return await work(ask, runId)
      } catch (error) {
        onError(error)
        return false
      } finally {
        deps.places.give(runId)
      }
    },
    stop(runId) {
      const run = active.get(runId)
      if (!run) return null
      run.abort.abort(new TurnError('interrupted'))
      return run.done.then(() => undefined)
    },
    async close() {
      closed = true
      for (const { abort } of active.values()) abort.abort(new TurnError('interrupted'))
      await Promise.allSettled([...active.values()].map(({ done }) => done))
    },
  }
}
