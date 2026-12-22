import { fitHistory, historyBytes, outputLimit } from './context.ts'
import { buildSystem } from './prompt.ts'
import { advance, next, type RetryState } from './retry.ts'
import {
  LIMITS,
  ModelError,
  STEP_GAP,
  TurnError,
  type Clock,
  type Entry,
  type History,
  type ModelEvent,
  type ModelProvider,
  type ModelRequest,
  type OpaqueState,
  type RunTurn,
  type TurnEnd,
  type TurnErrorCode,
  type TurnStore,
} from './types.ts'

type Finish = Extract<ModelEvent, { kind: 'finish' }>
/** What the person can read of the turn's earlier steps. */
interface Shown {
  bytes: number
  any: boolean
}
/** How one call went. What the store throws is not in here: that rejects the turn. */
type Reply =
  | { kind: 'finish'; finish: Finish; text: string; shown: Shown }
  | { kind: 'too_long' }
  /** `begun`: at least one event came, so the call may have cost something. */
  | { kind: 'error'; error: unknown; begun: boolean; textShown: boolean }

/**
 * One turn (RT-runtime.md 3): model, tools, results, model, until the agent is done. It has no effect of its own: every
 * call, row, piece of text, tool and wait goes through `deps`. It rejects only for an error that isn't the model's: one
 * thrown by the store, or by a broken `deps`.
 */
export const runTurn: RunTurn = async (spec, deps) => {
  const time = new WorkingTime(deps.clock)
  try {
    return await callUntilDone(spec, deps, time)
  } finally {
    time.stop()
  }
}

/** The 30 minutes of a turn. They stand still while a person is asked, and only then. */
class WorkingTime {
  private readonly late = new AbortController()
  readonly signal = this.late.signal
  private readonly clock: Clock
  private used = 0
  private since: number | null = null
  private timer = new AbortController()
  constructor(clock: Clock) {
    this.clock = clock
    this.go()
  }
  go(): void {
    if (this.since !== null) return
    this.since = this.clock.now()
    this.timer = new AbortController()
    this.clock.sleep(LIMITS.turnMs - this.used, this.timer.signal).then(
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
    return this.signal.aborted || this.spent() >= LIMITS.turnMs
  }
  private spent(): number {
    return this.used + (this.since === null ? 0 : this.clock.now() - this.since)
  }
}

async function callUntilDone(
  spec: Parameters<RunTurn>[0],
  { provider: providerFor, store, clock, tools }: Parameters<RunTurn>[1],
  time: WorkingTime,
): Promise<TurnEnd> {
  const halt = AbortSignal.any([spec.signal, time.signal])
  const system = buildSystem(spec)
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

  const failed = (code: TurnErrorCode): TurnEnd => ({ status: 'failed', code, leftOutTurns })
  const halted = (): TurnEnd | null => {
    if (spec.signal.aborted) return { status: 'cancelled', code: null, leftOutTurns }
    if (time.over()) return failed('turn_timeout')
    return null
  }

  for (;;) {
    const before = halted()
    if (before) return before
    const spend = await store.spend()
    if (spend !== 'ok') return halted() ?? failed(spend === 'over' ? 'spend_cap' : 'spend_unknown')

    // Read once, for the largest window of the turn.
    history ??= await store.history(historyBytes(spec.targets))
    const at = spec.targets.length - 1 - state.targetsLeft
    const target = spec.targets[at]
    if (!target) throw new Error('A turn needs at least one model')
    const maxOutputTokens = outputLimit(target.windowTokens)
    const request = {
      system,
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

    let provider: ModelProvider
    try {
      provider = providerFor(target.providerId)
    } catch (error) {
      if (error instanceof TurnError) return failed(error.code)
      throw error
    }

    const offered = tools?.offer() ?? null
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
      if (calls >= LIMITS.turnCalls) return failed('step_limit')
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
    // `rejected` costs nothing, so it is only for a call that can't have begun a reply: an error status, or `network`, which
    // the adapters keep for a connection that was never made.
    const rejected = !begun && modelError && (modelError.status !== null || code === 'network')
    if (rejected) await store.endCall(n, { outcome: 'rejected', code })
    else if (spec.signal.aborted) await store.endCall(n, { outcome: 'cancelled', code: null })
    else await store.endCall(n, { outcome: 'failed', code })

    const answered = begun || modelError?.answered === true
    const step = next({ ...state, textShown, answered }, code, modelError?.retryAfterMs ?? null)
    if (step.do === 'end') return halted() ?? failed(code)
    if (calls >= LIMITS.turnCalls) return halted() ?? failed('step_limit')
    if (step.do === 'smaller') {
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

/**
 * Reads one reply and hands it to the store piece by piece. It always lets go of the call before it answers. The wait for
 * each event is timed here: a server that only keeps the connection alive sends bytes, but no event.
 */
async function readReply(
  provider: ModelProvider,
  { store, clock }: { store: TurnStore; clock: Clock },
  halt: AbortSignal,
  shown: Shown,
  request: Omit<ModelRequest, 'signal'>,
): Promise<Reply> {
  const call = new AbortController()
  const signal = AbortSignal.any([halt, call.signal])
  let events: AsyncIterator<ModelEvent> | null = null
  let begun = false
  let text = ''
  let { bytes } = shown
  let cutCharacter = false
  try {
    for (;;) {
      let result: IteratorResult<ModelEvent>
      try {
        signal.throwIfAborted()
        events ??= provider.stream({ ...request, signal })[Symbol.asyncIterator]()
        const patience = begun ? LIMITS.silenceMs : LIMITS.firstEventMs
        result = await inTime(clock, patience, call, unlessAborted(signal, events.next()))
        if (result.done) throw new ModelError('incomplete')
      } catch (error) {
        return { kind: 'error', error, begun, textShown: text !== '' }
      }
      const event = result.value
      begun = true
      if (event.kind === 'finish') {
        const any = shown.any || text.trim() !== ''
        return { kind: 'finish', finish: event, text, shown: { bytes, any } }
      }
      if (event.text === '') continue
      if (event.kind === 'thinking') {
        await store.think(event.text)
        continue
      }
      bytes += Buffer.byteLength(event.text)
      // A character cut in two counts 3 bytes for each half, but only 4 when they are together.
      if (cutCharacter && /^[\uDC00-\uDFFF]/.test(event.text)) bytes -= 2
      cutCharacter = /[\uD800-\uDBFF]$/.test(event.text.slice(-1))
      if (bytes > LIMITS.replyBytes) return { kind: 'too_long' }
      // The words of two steps are two paragraphs of one reply.
      const apart = text === '' && shown.any ? STEP_GAP : ''
      text += event.text
      await store.show(apart + event.text)
    }
  } finally {
    // Not waited for: a provider that hangs here must not hold the turn.
    try {
      events?.return?.()?.catch(() => {})
    } catch {
      // The call is over either way.
    }
    call.abort()
  }
}

/** Why a reply that ended well still isn't an answer. */
function problemOf(finish: Finish, said: boolean): TurnErrorCode | null {
  if (finish.calls.length > 0) return 'protocol'
  switch (finish.reason) {
    case 'stop':
      // Only blank space looks like an empty reply too. After tools a model may have said everything before them.
      return said ? null : 'incomplete'
    case 'length':
      return 'output_limit'
    case 'refused':
      return 'refused'
    case 'tool_calls':
      return 'protocol'
  }
}

/** Aborts the call as `timeout` when the work takes longer. The time the store needs is not part of it. */
async function inTime<T>(
  clock: Clock,
  ms: number,
  call: AbortController,
  work: Promise<T>,
): Promise<T> {
  const came = new AbortController()
  clock.sleep(ms, came.signal).then(
    // A provider that hasn't answered at all is given up sooner, by its adapter (`answerMs`).
    () => call.abort(new ModelError('timeout', { answered: true })),
    () => {},
  )
  try {
    return await work
  } finally {
    came.abort()
  }
}

/** Stop ends the wait at once, also when a provider doesn't listen to its signal. */
function unlessAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}
