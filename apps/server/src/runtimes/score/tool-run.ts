import type { Gate, GateAnswer, GateRun } from './gate.ts'
import { LostPlace } from './tools/lost-place.ts'
import type { AskServer, AskedCall, CheckedCall, ToolResult, ToolRunner } from './tools/types.ts'
import type { Refusals } from './tool-step.ts'

// One call that was allowed: it runs and is stored.

export interface ToolDeps {
  gate: Pick<Gate, 'ask' | 'askList' | 'server' | 'ended' | 'noted'>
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

/** The gate's yes. What it holds is used up by the runner, whose first line takes it (`allowed.ts`). */
export type Yes = Extract<GateAnswer, { do: 'run' }>

/** `ask`: how the server of a connector asks the person. Throws `LostPlace`, and what `gate` or `results` throws. */
export async function runAllowed(
  call: AskedCall,
  { allowed }: Yes,
  deps: ToolDeps,
  signal: AbortSignal,
  ask?: AskServer,
): Promise<void> {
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
      result = await (own ?? deps.runners[checked.tool]).run(allowed, signal, ask)
    }
  } catch (error) {
    if (error instanceof LostPlace) lost = error
    else deps.onError(error)
  }
  // A page may have been asked for before the connection was cut.
  const cut = began && signal.aborted && result.state === 'error'
  if (cut && goesOut(allowed.call)) result = OTHER_SIDE
  deps.gate.ended(call.requestId, result.state)
  if (allowed.call.tool === 'mcp')
    await deps.gate.noted(
      call.requestId,
      result.state,
      result.why ?? { by: 'score', words: result.text },
    )
  await deps.results.done(call, result)
  if (lost) throw lost
}
