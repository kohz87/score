import {
  LIMITS,
  ModelError,
  STEP_GAP,
  type Clock,
  type ModelEvent,
  type ModelProvider,
  type ModelRequest,
  type TurnErrorCode,
  type TurnStore,
} from './types.ts'

// One reply of a model, read to its end: for a step of a turn, and for a summary.

export type Finish = Extract<ModelEvent, { kind: 'finish' }>
/** What the person can read of the turn's earlier steps. */
export interface Shown {
  bytes: number
  any: boolean
}
/** How one call went. What the store throws is not in here: that rejects the turn. */
export type Reply =
  | { kind: 'finish'; finish: Finish; text: string; shown: Shown }
  | { kind: 'too_long' }
  /** `begun`: at least one event came, so the call may have cost something. */
  | { kind: 'error'; error: unknown; begun: boolean; textShown: boolean }

/**
 * Reads one reply and hands it to the store piece by piece. It always lets go of the call before it answers. The wait for
 * each event is timed here: a server that only keeps the connection alive sends bytes, but no event.
 */
export async function readReply(
  provider: ModelProvider,
  { store, clock }: { store: Pick<TurnStore, 'show' | 'think'>; clock: Clock },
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
export function problemOf(finish: Finish, said: boolean): TurnErrorCode | null {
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

/**
 * `rejected` costs nothing, so it is only for a call that can't have begun a reply: an error status, or `network`, which the
 * adapters keep for a connection that was never made.
 */
const wasRejected = (error: unknown, begun: boolean): boolean =>
  !begun && error instanceof ModelError && (error.status !== null || error.code === 'network')

/** Ends the row of a call that brought no whole reply. `stop`: the signal of whoever may stop the work. */
export async function bookFailure(
  store: Pick<TurnStore, 'endCall'>,
  n: number,
  { error, begun }: Extract<Reply, { kind: 'error' }>,
  stop: AbortSignal,
) {
  const known = error instanceof ModelError ? error : null
  const code = known?.code ?? 'protocol'
  if (wasRejected(error, begun)) await store.endCall(n, { outcome: 'rejected', code })
  else if (stop.aborted) await store.endCall(n, { outcome: 'cancelled', code: null })
  else await store.endCall(n, { outcome: 'failed', code })
  return {
    code,
    answered: begun || known?.answered === true,
    retryAfterMs: known?.retryAfterMs ?? null,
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
export function unlessAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}
