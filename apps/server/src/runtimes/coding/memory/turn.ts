import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'
import { outsideReached } from '../../../domain/connector-sign-in/strangers.ts'
import { onlyLooks } from '../../../domain/goals/work/gate.ts'
import { redactBounded } from '../../../redact.ts'
import { TURN_STOPPED } from '../../score/tools/ask-person.ts'
import { memoryClosed, memoryRefusal, SUGGESTED } from '../../score/tools/memory-rights.ts'
import {
  createMemoryWork,
  MEMORY_TOOLS,
  RECALL_TOOL,
  type MemoryToolName,
} from '../../score/tools/memory-work.ts'
import { REMEMBER_TOOL } from '../../score/tools/names.ts'
import { boundEvent } from '../note.ts'
import type { ScreenAnswer, ScreenTool } from '../screen/types.ts'
import { getCodingAgent } from '../store.ts'
import { MEMORY_STEP, memoryStepOf, suggestedStep } from './step.ts'
import type { CodingMemory } from './types.ts'
import { mayHoldOutside } from './unseen.ts'

// The notes of a coding agent for one turn of it: the same work, limits and store as for Score's own agents. Whose notes they are was
// settled when the turn began, and no call can say otherwise.

/** The program's stream tells of a call before the call comes here, but over another way. */
const SEEN_WITHIN_MS = 3_000
const LOOK_EVERY_MS = 50
/** Then the program hears something, whatever Score is at. */
const ANSWER_WITHIN_MS = 30_000

const UNSEEN =
  'Score can’t see everything that was read in this chat, for example by a command outside the closed box, so it isn’t in your memory yet. The person sees it as a suggestion and decides.'
const PERSONS_LINE =
  'The person wrote this line, so it is still in the note. The person sees that you want to take it out and decides.'
const NOT_ITS_OWN =
  'Only the agent that the person talks to keeps notes, not one that it started. Tell it what is worth keeping.'
const LATE =
  'Score didn’t get to this in time, so it may not be noted. Try once more later: the same line is only kept once.'

const NOTE_HERE =
  'Only for a longer subject: the name of another note of yours, or of a new one. A new one isn’t in later chats by itself: you find it with `recall`.'
const LOOK_HERE = 'The name of the note, or words to search your notes for.'

/** A program isn't told the names of the other notes, so these two say how to find one. */
const inputOf = (name: MemoryToolName): z.ZodType => {
  const { input } = MEMORY_TOOLS[name]
  if (name === REMEMBER_TOOL)
    return MEMORY_TOOLS.remember.input.extend({
      note: MEMORY_TOOLS.remember.input.shape.note.describe(NOTE_HERE),
    })
  if (name === RECALL_TOOL)
    return MEMORY_TOOLS.recall.input.extend({
      note: MEMORY_TOOLS.recall.input.shape.note.describe(LOOK_HERE),
    })
  return input
}
const NAMES = Object.keys(MEMORY_TOOLS) as MemoryToolName[]
const TOOLS: readonly ScreenTool[] = NAMES.map((name) => ({
  ...{ name, description: MEMORY_TOOLS[name].description, input: inputOf(name) },
}))

const JobRow = z.object({ job_id: z.string() })
/** The chat of this turn while it runs and its agent is there. */
function jobOf(
  sqlite: DatabaseSync,
  { agentId, runId, turnId }: { agentId: string; runId: string; turnId: string },
): string | null {
  const row = sqlite
    .prepare(
      `SELECT m.job_id FROM message_runs m JOIN runs r ON r.id = ?1
       WHERE m.turn_id = ?2 AND m.agent_id = ?3 AND r.profile = ?3 AND m.job_id IS NOT NULL
         AND m.purpose IS NULL AND m.orchestration_attempt_id IS NULL AND r.status IN ('queued', 'running', 'waiting_for_approval')`,
    )
    .get(runId, turnId, agentId)
  return row === undefined || !getCodingAgent(sqlite, agentId) ? null : JobRow.parse(row).job_id
}

const StepRow = z.object({ seq: z.int(), preview: z.string(), parent: z.string().nullable() })

export function createCodingMemory(deps: Parameters<typeof createMemoryWork>[0]): CodingMemory {
  const { db } = deps
  const work = createMemoryWork(deps)
  return {
    begin(who) {
      const { agentId, runId, turnId } = who
      const has = db.read((sqlite) => {
        const jobId = jobOf(sqlite, who)
        // Not by what the chat has read so far: tools that come and go would cost the program what it has cached.
        return (
          jobId !== null &&
          !onlyLooks(sqlite, turnId) &&
          memoryClosed(sqlite, { runId, jobId }) === null
        )
      })
      if (!has) return null
      const ended = new AbortController()
      let writes = 0
      const used = new Set<number>()
      let queue: Promise<unknown> = Promise.resolve()

      /** The step of this call in the program's own stream: everything the program did before it is known then. */
      async function stepOf(name: string, input: unknown, signal: AbortSignal) {
        const event = { kind: 'tool_start', callId: '', ...memoryStepOf(name, input)! } as const
        const bound = boundEvent(event) as typeof event
        const preview = redactBounded(bound.preview, 2048)
        const until = performance.now() + SEEN_WITHIN_MS
        do {
          const rows = db.read((sqlite) =>
            sqlite
              .prepare(
                'SELECT seq, preview, parent_call_id AS parent FROM tool_calls WHERE run_id = ? AND tool = ? AND preview = ? ORDER BY seq',
              )
              .all(runId, MEMORY_STEP, preview),
          )
          const step = rows.map((row) => StepRow.parse(row)).find(({ seq }) => !used.has(seq))
          if (step) {
            used.add(step.seq)
            return step
          }
          await pause(LOOK_EVERY_MS)
        } while (!signal.aborted && performance.now() < until)
        return null
      }

      async function act(
        name: MemoryToolName,
        input: unknown,
        signal: AbortSignal,
      ): Promise<ScreenAnswer> {
        if (signal.aborted) return { text: TURN_STOPPED, failed: true }
        const reads = name === RECALL_TOOL
        const step = reads ? null : await stepOf(name, input, signal)
        if (step && step.parent !== null) return { text: NOT_ITS_OWN, failed: true }
        const { state, text } = await work.run(
          {
            ...{ agentId, runId, jobOf: (sqlite) => jobOf(sqlite, who) },
            refusal: (sqlite) => memoryRefusal(sqlite, who, jobOf(sqlite, who)),
            asksForPersons: PERSONS_LINE,
            // Before the program hears of it, so the end of the step finds it like this.
            suggested: (sqlite) =>
              void (
                step &&
                sqlite
                  .prepare('UPDATE tool_calls SET preview = ? WHERE run_id = ? AND seq = ?')
                  .run(suggestedStep(step.preview), runId, step.seq)
              ),
            writes: () => writes,
            waits: (sqlite, jobId) =>
              outsideReached(sqlite, { jobId })
                ? SUGGESTED
                : step === null || mayHoldOutside(sqlite, jobId)
                  ? UNSEEN
                  : null,
          },
          ...([name, input as Record<string, unknown>, signal] as const),
        )
        if (state === 'ok' && !reads) writes += 1
        return state === 'ok' ? { text } : { text, failed: true }
      }

      return {
        tools: TOOLS,
        end: () => ended.abort(),
        async call(name, input, gone) {
          const stop = AbortSignal.any([gone, ended.signal])
          if (stop.aborted) return { text: TURN_STOPPED, failed: true }
          const signal = AbortSignal.any([stop, AbortSignal.timeout(ANSWER_WITHIN_MS)])
          const late = new Promise<ScreenAnswer>((resolve) =>
            signal.addEventListener('abort', () =>
              resolve({ text: stop.aborted ? TURN_STOPPED : LATE, failed: true }),
            ),
          )
          // One at a time: how much was written is counted after each.
          const done = queue.then(() => act(name as MemoryToolName, input, signal))
          queue = done.catch(() => undefined)
          return Promise.race([done, late])
        },
      }
    },
  }
}
