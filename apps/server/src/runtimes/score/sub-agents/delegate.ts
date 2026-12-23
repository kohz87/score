import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { redactKeys } from '../../../redact-keys.ts'
import { take } from '../tools/allowed.ts'
import { callTotals } from '../run-row.ts'
import { TURN_STOPPED } from '../tools/ask-person.ts'
import { checkedArguments, parametersOf } from '../tools/checked-arguments.ts'
import type { GateFacts } from '../tools/gate-rules.ts'
import { RESULT_MAX_BYTES } from '../tools/limits.ts'
import { ownCaller } from '../tools/own-tools.ts'
import { toolText } from '../tools/tool-text.ts'
import type { ToolResult, ToolRunner } from '../tools/types.ts'
import type { OwnTool } from '../tool-specs.ts'
import { withoutSecrets, type EngineTools } from '../turn-tools.ts'
import type { ProviderFor, TurnPlace, TurnSpec } from '../types.ts'
import { CallTurns } from './call-turns.ts'
import type { ChildGates } from './child-gate.ts'
import { AllWaiting, helperPlaces, ParentPlace } from './child-places.ts'
import type { ChildStoreDeps } from './child-store.ts'
import { runChild, type ChildEnd } from './child-turn.ts'
import { admitChild, endChild, helperJob, helperLimits, HELPERS_OFF } from './limits.ts'

// `delegate`: small tasks for helpers that work side by side inside one call, so the turn's own loop still runs one call at
// a time (RT.R4-7).

export const DELEGATE = 'delegate'
export const MAX_TASKS = 16
/** What the parent gets back of one helper, when there is room for it. */
const ANSWER_BYTES = 16 * 1024
/** For "Helper 16 (not started): ", the note about what was cut, and the gap to the next. */
const FRAME_BYTES = 128

const INPUT = z.strictObject({
  tasks: z
    .array(
      z.strictObject({
        goal: z.string().min(1).max(4000).describe('What to do, and what to answer with.'),
        context: z
          .string()
          .max(20_000)
          .describe('All it must know for that. It sees nothing of this chat.')
          .optional(),
      }),
    )
    .min(1)
    .max(MAX_TASKS),
})

export const DELEGATE_SPEC: OwnTool = {
  name: DELEGATE,
  description:
    'Gives small, independent tasks to helpers that work at the same time, and waits for all of them. A helper is you with a ' +
    'clean context: it can use the workspace and the web, but it knows only what you write here, and it can’t ask back. ' +
    'You get the last text of each. Don’t let two helpers change the same file.',
  parameters: parametersOf(INPUT),
}

/** For the gate; null: not this tool. */
export const delegateRight = (name: string): GateFacts['own'] =>
  name === DELEGATE ? 'allowed' : null

/** A turn that may have helpers, from its start to its end. */
export interface ParentTurn {
  spec: TurnSpec
  provider: ProviderFor
  place: TurnPlace | null
  /** Stops and starts the turn's working time. */
  waiting(this: void, on: boolean): void
  /** Its helpers are at work. A turn runs one call at a time, so another `delegate` meanwhile comes from one of them. */
  busy: boolean
}

interface Answer {
  state: ChildEnd['state'] | 'not started'
  text: string
}
/** Two tries to store an end, as the engine does it for a run. After that the end of the run ends the card. */
const END_RETRY_MS = 100

/** Without keys first: half a key has no shape. */
function shortened(text: string, most: number): string {
  const bytes = Buffer.from(redactKeys(text))
  if (bytes.length <= most) return bytes.toString()
  const continues = (at: number) => (bytes[at]! & 0xc0) === 0x80
  let head = Math.floor(most / 2)
  while (continues(head)) head -= 1
  let tail = bytes.length - Math.floor(most / 2)
  while (tail < bytes.length && continues(tail)) tail += 1
  return `${bytes.toString('utf8', 0, head)}\n[… ${tail - head} bytes left out …]\n${bytes.toString('utf8', tail)}`
}

/** One part per task, in the order asked. Many long answers share what a result may hold, so that none is lost. */
export function resultOf(answers: readonly Answer[]): ToolResult {
  const share = Math.floor(RESULT_MAX_BYTES / answers.length) - FRAME_BYTES
  const parts = answers.map(
    ({ state, text }, index) =>
      `Helper ${index + 1} (${state}): ${shortened(text, Math.min(ANSWER_BYTES, share))}`,
  )
  return {
    state: answers.some(({ state }) => state === 'done') ? 'ok' : 'error',
    text: toolText(Buffer.from(parts.join('\n\n')), redactKeys),
  }
}

type Stores = Pick<ChildStoreDeps, 'db' | 'ingest' | 'clock' | 'onError'>

/** Null: it is counted and has its card. Else why not. */
async function admit(
  { ingest }: Stores,
  child: Parameters<typeof admitChild>[1],
): Promise<string | null> {
  let reason: string | null = null
  await ingest.submit({
    source: `score:${child.agentId}`,
    identity: `score:${child.id}:admitted`,
    apply({ sqlite, now }) {
      const answer = admitChild(sqlite, child, now)
      if (answer.start) return answer.drafts
      reason = answer.reason
      return []
    },
  })
  return reason
}

async function ended(
  { ingest, clock, onError }: Stores,
  { runId, childId }: { runId: string; childId: string },
  state: ChildEnd['state'],
  calls: readonly number[],
): Promise<void> {
  for (const last of [false, true])
    try {
      return void (await ingest.submit({
        source: 'score:runs',
        identity: `score:${childId}:end`,
        apply({ sqlite, now }) {
          const { costUsd: usd, inputTokens, outputTokens } = callTotals(sqlite, runId, calls)
          const tokens =
            inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens
          return endChild(sqlite, childId, { state, usd, tokens }, now)
        },
      }))
    } catch (error) {
      onError(withoutSecrets(error))
      if (!last) await clock.sleep(END_RETRY_MS, new AbortController().signal)
    }
}

export function createDelegate(
  deps: ChildStoreDeps & {
    turns: ReadonlyMap<string, ParentTurn>
    /** The turn's tools without this one. */
    parts: EngineTools
    gates: ChildGates
  },
): ToolRunner {
  const places = helperPlaces()
  const callTurns = new CallTurns()
  const refused = (text: string): ToolResult => ({ state: 'error', text })
  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'own' || call.name !== DELEGATE)
        throw new Error('This runner is for delegate only')
      const { runId, agentId, place, requestId } = allowed
      const { from, sessionId, limitsOf } = deps.db.read((sqlite) => {
        const from = ownCaller(sqlite, allowed)
        return {
          from,
          sessionId: sqlite.prepare('SELECT session_id FROM runs WHERE id = ?').get(runId)?.[
            'session_id'
          ],
          limitsOf: from && helperJob(sqlite, from.turnId),
        }
      })
      const turn = deps.turns.get(runId)
      if (signal.aborted || !from || limitsOf === null || !turn) return refused(TURN_STOPPED)
      if (turn.busy) return refused('A helper has no helpers.')
      const checked = checkedArguments(INPUT, call.args)
      if (!checked.ok) return refused(checked.text)

      const parent = { runId, agentId, turnId: from.turnId, sessionId: String(sessionId) }
      const [step, at] = requestId
        .slice(runId.length + 1)
        .split(':')
        .map(Number) as [number, number]
      const tasks = checked.args.tasks.map((task) => ({ ...task, childId: `sa_${randomUUID()}` }))
      const parentPlace = new ParentPlace(turn.place, signal)
      const waiting = new AllWaiting(
        tasks.map(({ childId }) => childId),
        (on) => {
          turn.waiting(on)
          parentPlace.waits(on)
        },
      )
      const { roomId, jobId } = from
      const limits = () =>
        deps.db.read((sqlite) => helperLimits(sqlite, { jobId: limitsOf, agentId }))
      if (!limits().enabled) return refused(HELPERS_OFF)
      const own = {
        ...{ ...deps, turn, places, callTurns, parentPlace, waiting, place },
        from: { roomId, jobId, step, call: at },
      }
      type Task = (typeof tasks)[number]
      /** It has a place. It never rejects. */
      const work = async ({ childId, goal, context = '' }: Task): Promise<Answer> => {
        try {
          if (signal.aborted) return { state: 'not started', text: 'the turn was stopped.' }
          const reason = await admit(deps, { id: childId, jobId: limitsOf, agentId, goal })
          if (reason !== null) return { state: 'not started', text: reason }
          const { calls, ...end } = await runChild({ parent, childId, goal, context }, own, signal)
          await ended(deps, { runId, childId }, end.state, calls)
          return end
        } catch (error) {
          deps.onError(withoutSecrets(error))
          return { state: 'not started', text: 'Score could not store it.' }
        } finally {
          places.give(childId)
          waiting.finished(childId)
        }
      }
      turn.busy = true
      try {
        const answers: Promise<Answer>[] = []
        const working = new Set<Promise<Answer>>()
        const full = () => working.size > 0 && working.size >= limits().atOnce
        for (const [index, task] of tasks.entries()) {
          const rest = tasks.slice(index).map(({ childId }) => childId)
          while (!signal.aborted) {
            if (full()) {
              waiting.held(rest)
              await Promise.race(working)
              continue
            }
            await parentPlace.ready(signal).catch(() => undefined)
            await places.again(task.childId, signal).catch(() => undefined)
            // The person may have made the limit smaller meanwhile. A place is never kept while waiting for another helper:
            // that one may need it to go on.
            if (!full()) break
            places.give(task.childId)
          }
          const answer = work(task)
          answers.push(answer)
          working.add(answer)
          void answer.then(() => working.delete(answer))
        }
        // None of them rejects, so the call ends only when every helper has.
        const result = resultOf(await Promise.all(answers))
        // A turn that was stopped meanwhile has no place, and doesn't go on.
        await parentPlace.ready(signal).catch(() => undefined)
        return result
      } finally {
        turn.busy = false
      }
    },
  }
}
