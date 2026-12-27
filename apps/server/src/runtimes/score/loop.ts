import {
  fitHistory,
  historyBytes,
  needsCompaction,
  outputLimit,
  requestTokens,
  specBytes,
} from './context.ts'
import { PictureHold, sentPictures } from './held-pictures.ts'
import { makeRoom } from './make-room.ts'
import { buildSystem } from './prompt.ts'
import { bookFailure, problemOf, readReply } from './read-reply.ts'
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
  /** By target: what one model refuses, another may take. */
  const holds = new Map<number, PictureHold>()

  const ending = (status: TurnEnd['status'], code: TurnErrorCode | null = null): TurnEnd => ({
    ...{ status, code, leftOutTurns },
  })
  const failed = (code: TurnErrorCode) => ending('failed', code)
  const halted = (): TurnEnd | null => {
    if (spec.signal.aborted) return ending('cancelled')
    if (time.over()) return failed('turn_timeout')
    return null
  }

  /** `refused`: the size of the request that the vendor found too long. */
  const shorten = async (
    before: History,
    at: number,
    refused: number | null,
  ): Promise<'stored' | 'failed' | 'nothing'> => {
    const target = spec.targets[at]!
    const made = await makeRoom(
      { history: before, target, refused, signal: halt },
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
    const spend = await store.spend(halt)
    if (spend !== 'ok') return halted() ?? failed(spend === 'over' ? 'spend_cap' : 'spend_unknown')

    // Read once, for the largest window of the turn, and again after a summary.
    history ??= await store.history(historyBytes(spec.targets))
    // Asked before each request: a message may be deleted while the turn works.
    const seen = await store.pictures?.([
      ...history.entries.flatMap((entry) => (entry.pictures ? [entry.turnId] : [])),
      spec.turnId,
    ])
    const at = spec.targets.length - 1 - state.targetsLeft
    const target = spec.targets[at]
    if (!target) throw new Error('A turn needs at least one model')
    const takesPictures = target.pictures === true
    const hold =
      holds.get(at) ??
      new PictureHold(takesPictures ? await store.heldPictures?.(target) : undefined)
    holds.set(at, hold)
    const maxOutputTokens = outputLimit(target.windowTokens)
    // Before the request is fitted: the tools take a part of the window too.
    const offered = tools?.offer(target) ?? null
    const toolBytes = specBytes(offered?.specs ?? [])
    const request = {
      system,
      toolBytes,
      history: history.entries.map((entry) =>
        entry.pictures ? { ...entry, pictures: seen?.get(entry.turnId) ?? [] } : entry,
      ),
      input: spec.input,
      inputPictures: seen?.get(spec.turnId) ?? [],
      steps,
      windowTokens: target.windowTokens,
      maxOutputTokens,
      ...{ pictures: takesPictures, kind: target.kind, held: hold.held },
    }
    const fit = () => {
      const made = fitHistory({ ...request, drop: smallerAt === null ? 'none' : 'half' })
      // A fallback with a small window may have no turn left to halve, and so may a later step. Neither was refused yet.
      return made.tooBig && (smallerAt !== at || smallerWith !== steps.length)
        ? fitHistory({ ...request, drop: 'none' })
        : made
    }
    let fitted = fit()
    while (fitted.tooBig && hold.forRoom(sentPictures(fitted.messages, request))) {
      // It is another request than the one that was too long.
      smallerWith = -1
      fitted = fit()
    }
    if (fitted.tooBig) return failed('context_full')
    const sent = sentPictures(fitted.messages, request)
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
      const held = hold.answered(sent)
      await store.commitStep(n, {
        ...{ text, usage },
        ...(asked.length > 0 ? { calls: asked } : {}),
        ...(held.size > 0 ? { held } : {}),
      })
      if (!offered || asked.length === 0) {
        const code = problemOf(finish, reply.shown.any)
        return code ? failed(code) : ending('completed')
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
      if (end === 'stopped') return halted() ?? ending('cancelled')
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

    if (!(reply.error instanceof ModelError) && halt.aborted) {
      await store.endCall(n, { outcome: spec.signal.aborted ? 'cancelled' : 'failed', code: null })
      return halted() ?? failed('turn_timeout')
    }
    const { code, answered, retryAfterMs } = await bookFailure(store, n, reply, spec.signal)
    const { textShown } = reply
    // Which pictures a vendor takes, and how it counts them, isn't known for sure: rather an answer without some than none.
    const mayRepeat = !textShown && calls < kind.turnCalls
    if (mayRepeat && code === 'bad_request' && hold.afterRefusal(sent)) continue
    if (mayRepeat && code === 'context_full' && hold.withoutEarlier(sent)) continue
    const step = next({ ...state, textShown, answered }, code, retryAfterMs)
    if (step.do === 'end') {
      if (!mayRepeat || code !== 'context_full' || !hold.forRoom(sent))
        return halted() ?? failed(code)
      smallerWith = -1
      continue
    }
    if (calls >= kind.turnCalls) return halted() ?? failed('step_limit')
    if (step.do === 'smaller') {
      const refused = requestTokens(system, fitted.messages, toolBytes)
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
