import {
  estimateTokens,
  fitHistory,
  historyBytes,
  needsCompaction,
  outputLimit,
  requestTokens,
} from './context.ts'
import { makeRoom } from './make-room.ts'
import { buildSystem } from './prompt.ts'
import { problemOf, readReply, wasRejected } from './read-reply.ts'
import { advance, next, type RetryState } from './retry.ts'
import {
  LIMITS,
  ModelError,
  TurnError,
  type Clock,
  type Entry,
  type History,
  type ModelProvider,
  type OpaqueState,
  type RunTurn,
  type ToolSpec,
  type TurnEnd,
  type TurnErrorCode,
  type TurnSpec,
} from './types.ts'

/**
 * One turn (RT-runtime.md 3): model, tools, results, model, until the agent is done. It has no effect of its own: every
 * call, row, piece of text, tool and wait goes through `deps`. It rejects only for an error that isn't the model's: one
 * thrown by the store, or by a broken `deps`.
 */
export const turnWith =
  (kind: TurnKind): RunTurn =>
  async (spec, deps) => {
    const time = new WorkingTime(deps.clock, kind.turnMs)
    try {
      return await callUntilDone(kind, spec, deps, time)
    } finally {
      time.stop()
    }
  }

/** What a turn of an agent and the turn of a helper inside it don't share. */
export interface TurnKind {
  turnMs: number
  /** Model calls, every try counted. */
  turnCalls: number
  system(this: void, spec: TurnSpec): string
}
export const runTurn: RunTurn = turnWith({
  ...{ turnMs: LIMITS.turnMs, turnCalls: LIMITS.turnCalls },
  system: buildSystem,
})

/** The working time of a turn. It stands still while a person is asked, and only then. */
class WorkingTime {
  private readonly late = new AbortController()
  readonly signal = this.late.signal
  private readonly clock: Clock
  private readonly most: number
  private used = 0
  private since: number | null = null
  private timer = new AbortController()
  constructor(clock: Clock, most: number) {
    this.clock = clock
    this.most = most
    this.go()
  }
  go(): void {
    if (this.since !== null) return
    this.since = this.clock.now()
    this.timer = new AbortController()
    this.clock.sleep(this.most - this.used, this.timer.signal).then(
      () => this.late.abort(),
      () => {},
    )
  }
  stop(): void {
    this.used = this.spent()
    this.since = null
    this.timer.abort()
  }
  over(): boolean {
    return this.signal.aborted || this.spent() >= this.most
  }
  private spent(): number {
    return this.used + (this.since === null ? 0 : this.clock.now() - this.since)
  }
}

async function callUntilDone(
  kind: TurnKind,
  spec: Parameters<RunTurn>[0],
  { provider: providerFor, store, clock, tools }: Parameters<RunTurn>[1],
  time: WorkingTime,
): Promise<TurnEnd> {
  const halt = AbortSignal.any([spec.signal, time.signal])
  const system = kind.system(spec)
  let leftOutTurns = 0
  let history: History | null = null
  let state: RetryState = {
    tries: 1,
    targetsLeft: spec.targets.length - 1,
    smallerUsed: false,
    textShown: false,
    answered: false,
  }
  /** The target that answered `context_full`. */
  let smallerAt: number | null = null
  /** How many entries the turn had then. */
  let smallerWith = 0
  /** What this turn did so far, as it is stored. */
  const steps: Entry[] = []
  let replay: OpaqueState | null = null
  let calls = 0
  let shown = { bytes: 0, any: false }
  /** The turn's one summary was made, or tried. */
  let summarised = false
  /** Targets for which there was nothing worth a summary. */
  const nothingFor = new Set<number>()

  const failed = (code: TurnErrorCode): TurnEnd => ({ status: 'failed', code, leftOutTurns })
  const halted = (): TurnEnd | null => {
    if (spec.signal.aborted) return { status: 'cancelled', code: null, leftOutTurns }
    if (time.over()) return failed('turn_timeout')
    return null
  }

  /** `refused`: the size of the request that the vendor found too long. */
  const shorten = async (
    { entries, olderTurns }: History,
    at: number,
    refused: number | null,
  ): Promise<'stored' | 'failed' | 'nothing'> => {
    const target = spec.targets[at]!
    const made = await makeRoom(
      { history: { entries, olderTurns }, target, refused, signal: halt },
      { providerFor, store, clock },
    )
    if (made === 'nothing') nothingFor.add(at)
    else summarised = true
    // Read again, with the summary in the place of what it covers.
    if (made === 'stored') history = null
    return made
  }

  for (;;) {
    const before = halted()
    if (before) return before
    const spend = await store.spend()
    if (spend !== 'ok') return halted() ?? failed(spend === 'over' ? 'spend_cap' : 'spend_unknown')

    // Read once, for the largest window of the turn, and again after a summary.
    history ??= await store.history(historyBytes(spec.targets))
    const at = spec.targets.length - 1 - state.targetsLeft
    const target = spec.targets[at]
    if (!target) throw new Error('A turn needs at least one model')
    const maxOutputTokens = outputLimit(target.windowTokens)
    const offered = tools?.offer() ?? null
    const toolBytes = specBytes(offered?.specs ?? [])
    const request = {
      ...{ system, toolBytes },
      history: history.entries,
      input: spec.input,
      steps,
      windowTokens: target.windowTokens,
      maxOutputTokens,
    }
    let fitted = fitHistory({ ...request, drop: smallerAt === null ? 'none' : 'half' })
    // A fallback with a small window may have no turn left to halve, and so may a later step. Neither was refused yet.
    if (fitted.tooBig && (smallerAt !== at || smallerWith !== steps.length))
      fitted = fitHistory({ ...request, drop: 'none' })
    if (fitted.tooBig) return failed('context_full')
    // Not `nothing`: calls were made, so everything is looked at again.
    if (
      !summarised &&
      !nothingFor.has(at) &&
      needsCompaction({ ...request, olderTurns: history.olderTurns }, target.windowTokens) &&
      (await shorten(history, at, null)) !== 'nothing'
    )
      continue

    let provider: ModelProvider
    try {
      provider = providerFor(target.providerId)
    } catch (error) {
      if (error instanceof TurnError) return failed(error.code)
      throw error
    }

    // Stop may have come while the store answered: then no row and no call.
    const stopped = halted()
    if (stopped) return stopped
    const n = await store.beginCall(target)
    // Or while the row was stored: nothing was sent, so the call cost nothing.
    const unsent = halted()
    if (unsent) {
      await store.endCall(n, { outcome: 'rejected', code: null })
      return unsent
    }
    calls += 1
    leftOutTurns = history.olderTurns + fitted.leftOutTurns
    const reply = await readReply(provider, { store, clock }, halt, shown, {
      model: target.model,
      system,
      messages: fitted.messages,
      tools: offered?.specs ?? [],
      maxOutputTokens,
      effort: spec.effort,
      replay,
    })

    if (reply.kind === 'finish') {
      const { finish, text } = reply
      const asked = offered && finish.reason === 'tool_calls' ? finish.calls : []
      // Always, also after Stop: the reply is complete and was paid for. With its calls, before anybody is asked about one:
      // after a restart it is known what was wanted.
      const { usage } = finish
      await store.commitStep(n, { text, usage, ...(asked.length > 0 ? { calls: asked } : {}) })
      if (!offered || asked.length === 0) {
        const code = problemOf(finish, reply.shown.any)
        return code ? failed(code) : { status: 'completed', code: null, leftOutTurns }
      }
      const over = halted()
      if (over) return over
      // The last call may still answer. What it asks for has nobody left to read the result.
      if (calls >= kind.turnCalls) return failed('step_limit')
      const { end, entries } = await offered.run({
        ...{ n, text, calls: asked, signal: halt },
        waiting: (on) => (on ? time.stop() : time.go()),
      })
      if (end === 'not_allowed') return failed('not_allowed')
      // Stopped without a signal: somebody else ended the run.
      if (end === 'stopped') return halted() ?? { status: 'cancelled', code: null, leftOutTurns }
      steps.push(...entries)
      replay = finish.state
      shown = reply.shown
      // A new step has its own tries. The model stays, and so does what was left out to make the request fit.
      state = { ...state, tries: 1, textShown: false, answered: false }
      continue
    }
    if (reply.kind === 'too_long') {
      await store.endCall(n, { outcome: 'failed', code: null })
      return failed('output_limit')
    }

    const { error, begun, textShown } = reply
    const modelError = error instanceof ModelError ? error : null
    if (!modelError && halt.aborted) {
      await store.endCall(n, { outcome: spec.signal.aborted ? 'cancelled' : 'failed', code: null })
      return halted() ?? failed('turn_timeout')
    }
    const code = modelError?.code ?? 'protocol'
    if (wasRejected(error, begun)) await store.endCall(n, { outcome: 'rejected', code })
    else if (spec.signal.aborted) await store.endCall(n, { outcome: 'cancelled', code: null })
    else await store.endCall(n, { outcome: 'failed', code })

    const answered = begun || modelError?.answered === true
    const step = next({ ...state, textShown, answered }, code, modelError?.retryAfterMs ?? null)
    if (step.do === 'end') return halted() ?? failed(code)
    if (calls >= kind.turnCalls) return halted() ?? failed('step_limit')
    if (step.do === 'smaller') {
      const refused = requestTokens(system, fitted.messages) + estimateTokens(toolBytes)
      if (!summarised && (await shorten(history, at, refused)) === 'stored') continue
      smallerAt = at
      smallerWith = steps.length
    }
    if (step.do === 'again') {
      try {
        await clock.sleep(step.afterMs, halt)
      } catch (error) {
        if (!halt.aborted) throw error
      }
    }
    state = advance(state, step.do)
  }
}

/** As `toolSpecs` counts them. */
const specBytes = (specs: readonly ToolSpec[]): number =>
  specs.reduce((sum, spec) => sum + Buffer.byteLength(JSON.stringify(spec)), 0)
