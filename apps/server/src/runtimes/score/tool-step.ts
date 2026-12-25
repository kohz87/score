import type { GateAnswer } from './gate.ts'
import { batchAt, runBatch } from './tool-group.ts'
import { runAllowed, type ToolDeps } from './tool-run.ts'
import { MAX_CALLS_PER_STEP } from './tools/limits.ts'
import type { AskedCall } from './tools/types.ts'

// The calls of one reply, in order and one at a time: ask the gate, run, store (RT-runtime.md 3.1, step 6).
// Those of one connector's tool are asked together, at the place of the first, so that the person is asked once. Each still runs
// at its own place: a later one may count on what stands between them (`tool-group.ts`).

export type { ToolDeps } from './tool-run.ts'

/** The turn's answers of the person: `seen` is true at the third "no" without a "yes" in between. Calls that were asked together count once. */
export interface Refusals {
  seen(call: AskedCall, ...asked: readonly AskedCall[]): boolean
}
const TIRED_AFTER = 3

/** `answerTo`: what the person said about this very call, or null when nobody was asked or nobody answered. */
export function countRefusals(answerTo: (requestId: string) => 'yes' | 'no' | null): Refusals {
  let inARow = 0
  return {
    seen(...calls) {
      const answers = calls.map(({ requestId }) => answerTo(requestId))
      if (answers.includes('no')) inARow += 1
      else if (answers.includes('yes')) inARow = 0
      return inARow >= TIRED_AFTER
    },
  }
}

const TOO_MANY = `Only ${MAX_CALLS_PER_STEP} calls fit in one step. This one didn't run.`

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
  // A connector's tool, with all its calls of this step; a call of any other stands alone.
  const together = Map.groupBy(calls.slice(0, MAX_CALLS_PER_STEP), (call) =>
    typeof deps.run.table.fromModel(call.name) === 'object' ? call.name : call,
  )
  const starts = new Map<AskedCall, () => GateAnswer>()
  for (let index = 0; index < calls.length; index += 1) {
    const call = calls[index]!
    if (signal.aborted) return 'stopped'
    if (index >= MAX_CALLS_PER_STEP) {
      await deps.results.done(call, { state: 'error', text: TOO_MANY })
      continue
    }
    const group = together.get(call.name)
    if (group) {
      if (group[0] === call) {
        const answers = await deps.gate.askList(group, deps.run, signal)
        if (answers === 'stopped') return 'stopped'
        group.forEach((one, at) => starts.set(one, answers[at]!))
      }
      const batch = batchAt(calls.slice(0, MAX_CALLS_PER_STEP), index)
      const answers = batch.map((one) => starts.get(one)!)
      if ((await runBatch(batch, answers, deps, signal)) === 'stopped') return 'stopped'
      index += batch.length - 1
      const [first, ...others] = group as [AskedCall]
      if (batch.at(-1) === group.at(-1) && deps.refusals.seen(first, ...others))
        return 'not_allowed'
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
    await runAllowed(call, answer, deps, signal)
  }
  return signal.aborted ? 'stopped' : 'done'
}
