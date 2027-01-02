import { redactKeys } from '../../../redact-keys.ts'
import { turnWith } from '../loop.ts'
import type { Places } from '../places.ts'
import { buildSystem } from '../prompt.ts'
import { sentenceOf } from '../sentences.ts'
import type { ToolFacts } from '../tool-specs.ts'
import { turnTools, withoutSecrets, type EngineTools, type ToolRun } from '../turn-tools.ts'
import type { ClosableTurnStore, RunRef } from '../turn-store.ts'
import type { Place } from '../tools/types.ts'
import type { ProviderFor, TurnEnd, TurnErrorCode, TurnSpec } from '../types.ts'
import type { ChildGates } from './child-gate.ts'
import type { CallTurns } from './call-turns.ts'
import type { AllWaiting, ParentPlace } from './child-places.ts'
import { openChildStore, type ChildSession, type ChildStoreDeps } from './child-store.ts'

// One helper: the loop of its parent, played once with a clean context and fewer tools (RT.R4-7).

export interface ChildSpec {
  /** The turn that asked for it. */
  parent: RunRef
  /** `sa_<uuid>`: also the id of its session, its place and its cards. */
  childId: string
  goal: string
  context: string
}
export interface ChildDeps extends ChildStoreDeps {
  /** What the parent's turn runs on, and with which providers. */
  turn: { spec: TurnSpec; provider: ProviderFor }
  /** The parent's tools, before `delegate` is added. */
  parts: EngineTools
  gates: ChildGates
  places: Places
  callTurns: CallTurns
  parentPlace: ParentPlace
  waiting: AllWaiting
  place: Place
  from: Pick<ChildSession, 'roomId' | 'jobId' | 'step' | 'call'>
}
export interface ChildEnd {
  state: 'done' | 'failed'
  text: string
  /** The numbers of its model calls. */
  calls: readonly number[]
}

const TURN_MINUTES = 15
export const CHILD_LIMITS = { turnMs: TURN_MINUTES * 60_000, turnCalls: 30 } as const

/** Of Score's own tools, those that only read. No `delegate`: a helper has no helpers. */
const OWN_TOOLS: ReadonlySet<string> = new Set(['knowledge.search', 'knowledge.read', 'load_skill'])

/** What a helper can use of what its parent can: never anything else. */
export const helperFacts = (facts: ToolFacts): ToolFacts => ({
  ...facts,
  own: facts.own.filter(({ name }) => OWN_TOOLS.has(name)),
  // One desk, and one who drives it. The gate refuses a helper too.
  browser: false,
  desktop: false,
})

/** The parent's system text without who the parent is: its Persona, its memory, and the first line, which says who reads it. */
export function childSystem(agentId: string, spec: TurnSpec): string {
  const whole = buildSystem({
    ...spec,
    persona: '',
    home: '',
    memory: '',
    helpers: '',
    draws: false,
  })
  const rest = whole.slice(whole.indexOf('\n'))
  return `You are a helper of ${agentId}. Do this one task and answer with the result. Nobody else reads it.${rest}`
}

const FAILED = 'The helper failed.'
const STOPPED = 'It was stopped.'
const OWN_WORDS: Partial<Record<TurnErrorCode, string>> = {
  step_limit: `It stopped after ${CHILD_LIMITS.turnCalls} steps.`,
  turn_timeout: `It stopped after ${TURN_MINUTES} minutes.`,
  not_allowed: "It stopped, because the person didn't allow what it tried.",
}

function endOf({ status, code }: TurnEnd, text: string): Omit<ChildEnd, 'calls'> {
  if (status === 'cancelled') return { state: 'failed', text: STOPPED }
  if (code !== null) return { state: 'failed', text: OWN_WORDS[code] ?? sentenceOf(code) }
  return text.trim() === ''
    ? { state: 'failed', text: sentenceOf('incomplete') }
    : { state: 'done', text }
}

/** It has a place when it is called. It never rejects: what went wrong inside is for the server's log. */
export async function runChild(
  { parent, childId, goal, context }: ChildSpec,
  deps: ChildDeps,
  signal: AbortSignal,
): Promise<ChildEnd> {
  const { db, clock, turn, parts, places, parentPlace, waiting, place, from, onError } = deps
  const { runId, turnId, agentId, sessionId } = parent
  /** The helper's own working time. */
  let told: ((on: boolean) => void) | null = null
  let store: ClosableTurnStore | null = null
  let calls: readonly number[] = []
  const { gate, close } = deps.gates.open(
    { childId, runId, agentId },
    {
      paused() {
        told?.(true)
        waiting.waits(childId, true)
        places.give(childId)
      },
      async resume(_, halt) {
        told?.(false)
        waiting.waits(childId, false)
        // In this order: see `helperPlaces`.
        await parentPlace.ready(halt)
        await places.again(childId, halt)
      },
    },
  )
  try {
    const input = redactKeys(
      context.trim() === '' ? goal : `${goal}\n\nWhat you need for it:\n\n${context}`,
    )
    const opened = await openChildStore(deps, { parent, childId, ...from }, input)
    ;({ store, calls } = opened)
    // The parent's session: a "for this session" is about the chat that the person sees.
    const run: ToolRun = {
      ...{ runId, turnId, agentId, sessionId, jobId: from.jobId, place },
      helperId: childId,
    }
    const tools = turnTools(
      {
        ...parts,
        gate,
        facts: (asked) => helperFacts(parts.facts(asked)),
      },
      { db, onError },
      run,
      store,
      (tell) => (told = tell),
    )
    const play = turnWith({ ...CHILD_LIMITS, system: (spec) => childSystem(agentId, spec) })
    const { provider } = turn
    const end = await play({ ...turn.spec, input, signal }, { provider, store, clock, tools })
    await store.close()
    return { ...endOf(end, opened.lastText()), calls }
  } catch (error) {
    if (signal.aborted) return { state: 'failed', text: STOPPED, calls }
    onError(withoutSecrets(error))
    return { state: 'failed', text: FAILED, calls }
  } finally {
    close()
    // What couldn't be stored was reported above.
    await store?.close().catch(() => undefined)
  }
}
