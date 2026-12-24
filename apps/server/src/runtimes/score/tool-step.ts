import type { Gate, GateRun } from './gate.ts'
import { MAX_CALLS_PER_STEP } from './tools/limits.ts'
import { LostPlace } from './tools/lost-place.ts'
import type { AskedCall, CheckedCall, ToolResult, ToolRunner } from './tools/types.ts'

// The calls of one reply, in order and one at a time: ask the gate, run, store (RT-runtime.md 3.1, step 6).

export interface ToolDeps {
  gate: Pick<Gate, 'ask' | 'ended'>
  /** With the names of the request these calls answer. */
  run: GateRun
  runners: Record<CheckedCall['tool'], ToolRunner>
  /** Those of Score's own tools that have a runner of their own, by name. */
  ownRunners?: ReadonlyMap<string, ToolRunner> | undefined
  results: {
    started(call: AskedCall, checked: CheckedCall): Promise<void>
    done(call: AskedCall, result: ToolResult): Promise<void>
  }
  refusals: Refusals
  /** Why a runner threw; nobody else is told. */
  onError(this: void, error: unknown): void
}

/** The turn's answers of the person: `seen` is true at the third "no" without a "yes" in between. */
export interface Refusals {
  seen(call: AskedCall): boolean
}
const TIRED_AFTER = 3

/** `answerTo`: what the person said about this very call, or null when nobody was asked or nobody answered. */
export function countRefusals(answerTo: (requestId: string) => 'yes' | 'no' | null): Refusals {
  let inARow = 0
  return {
    seen({ requestId }) {
      const answer = answerTo(requestId)
      if (answer === 'yes') inARow = 0
      if (answer === 'no') inARow += 1
      return inARow >= TIRED_AFTER
    },
  }
}

const TOO_MANY = `Only ${MAX_CALLS_PER_STEP} calls fit in one step. This one didn't run.`
const FAILED: ToolResult = { state: 'error', text: 'The tool failed.' }
const OTHER_SIDE: ToolResult = {
  state: 'unknown',
  text: 'Stopped. Whether the other side got this request is unknown.',
}

/** What can have reached another computer when it was cut off, or done something there. */
const goesOut = (call: CheckedCall): boolean =>
  call.tool === 'web_fetch' ||
  call.tool === 'web_search' ||
  (call.tool === 'browser' && !['read', 'look', 'scroll', 'close'].includes(call.action.do))

/**
 * `stopped` and `not_allowed` leave the calls that are left without a result: the request builder gives them one. What
 * `gate.ended` or `results` throws is thrown on, so no further call runs after a result that isn't stored; so is
 * `LostPlace`, since the turn no longer has the right to work.
 */
export async function runStep(
  calls: readonly AskedCall[],
  deps: ToolDeps,
  signal: AbortSignal,
): Promise<'done' | 'stopped' | 'not_allowed'> {
  for (const [index, call] of calls.entries()) {
    if (signal.aborted) return 'stopped'
    if (index >= MAX_CALLS_PER_STEP) {
      await deps.results.done(call, { state: 'error', text: TOO_MANY })
      continue
    }
    const answer = await deps.gate.ask(call, deps.run, signal)
    if (answer.do === 'stopped') return 'stopped'
    const tired = deps.refusals.seen(call)
    if (answer.do === 'refused') {
      await deps.results.done(call, { state: 'error', text: answer.text })
      if (tired) return 'not_allowed'
      continue
    }
    const { allowed } = answer
    let result = FAILED
    let began = false
    let lost: LostPlace | undefined
    try {
      // Before the tool: what the chat can't show isn't run.
      await deps.results.started(call, allowed.call)
      // Nothing is awaited between this look and the start.
      if (signal.aborted) result = { state: 'error', text: 'Stopped before the tool was started.' }
      else {
        began = true
        const { call: checked } = allowed
        const own = checked.tool === 'own' ? deps.ownRunners?.get(checked.name) : undefined
        result = await (own ?? deps.runners[checked.tool]).run(allowed, signal)
      }
    } catch (error) {
      if (error instanceof LostPlace) lost = error
      else deps.onError(error)
    }
    // A page may have been asked for before the connection was cut.
    const cut = began && signal.aborted && result.state === 'error'
    if (cut && goesOut(allowed.call)) result = OTHER_SIDE
    deps.gate.ended(call.requestId, result.state)
    await deps.results.done(call, result)
    if (lost) throw lost
  }
  return signal.aborted ? 'stopped' : 'done'
}
