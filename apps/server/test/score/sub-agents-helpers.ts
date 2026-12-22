import { SUBAGENT_LIMITS } from '@score/contract'
import { expect } from 'vitest'
import { setCeiling } from '../../src/domain/subagents.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import type { ModelRequest, ToolCall } from '../../src/runtimes/score/types.ts'
import { copyOf, rows, type Row } from './engine-helpers.ts'
import {
  step,
  toolsWorld,
  wellFormed,
  type Seen,
  type ToolsWorld,
  type WorldOptions,
} from './tools-loop-helpers.ts'

// A turn whose agent gives tasks away: the real loop, gate and engine, and what each helper's model says, by its goal.

export const HELPER = 'You are a helper of '
export const isHelper = ({ system }: ModelRequest) => system.startsWith(HELPER)
export const delegate = (goals: readonly string[], callId = 'd-1'): ToolCall => ({
  callId,
  name: 'delegate',
  args: { tasks: goals.map((goal) => ({ goal })) },
})

const textOf = (message: ModelRequest['messages'][number] | undefined) =>
  (message?.parts ?? []).flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('')
/** The first line of the task of a helper; of a turn, what the person said last. */
export const taskOf = (request: ModelRequest): string =>
  textOf(
    isHelper(request)
      ? request.messages[0]
      : request.messages.findLast(({ role }) => role === 'user'),
  ).split('\n')[0]!
/** What a call was answered with. */
export const resultsOf = ({ messages }: ModelRequest): { ok: boolean; text: string }[] =>
  messages.flatMap(({ parts }) =>
    parts.flatMap((part) =>
      part.kind === 'tool_result' ? [{ ok: part.ok, text: part.text }] : [],
    ),
  )

type Scripts = Record<string, (readonly FakeStep[])[]>
/** Plays each helper's own steps, and the turn's; who has none left says that it is done. */
export function helpersWorld(
  turn: (readonly FakeStep[])[],
  helpers: Scripts,
  options: Partial<WorldOptions> = {},
) {
  const made = options.made ?? copyOf()
  // As many at once as a call can name. A test of the limits sets its own afterwards.
  setCeiling(made.db.sqlite, 'builder', { maxConcurrent: SUBAGENT_LIMITS.maxConcurrent })
  const [turnLeft, left] = [[...turn], structuredClone(helpers)]
  const requests: { task: string; helper: boolean; request: ModelRequest }[] = []
  const world = toolsWorld({
    helpers: true,
    script(_, request) {
      const [task, helper] = [taskOf(request), isHelper(request)]
      requests.push({ task, helper, request })
      if (helper) return left[task]?.shift() ?? step(`Done with ${task}.`)
      return turnLeft.shift() ?? step('All done.')
    },
    ...options,
    made,
  })
  return {
    ...world,
    requests,
    helperRequests: (task?: string) =>
      requests.flatMap((each) =>
        each.helper && (task === undefined || each.task === task) ? [each.request] : [],
      ),
    /** What the turn got of its helpers. */
    answers: () => resultsOf(requests.filter((each) => !each.helper).at(-1)!.request),
  }
}

export const sessionsOf = (db: ToolsWorld['db'], runId: string): string[] =>
  rows(
    db,
    "SELECT DISTINCT session_id FROM score_entries WHERE run_id = ? AND session_id LIKE 'sa_%'",
    runId,
  ).map((row) => String(row['session_id']))

/** Each entry with the session it is in. */
const entries = (db: ToolsWorld['db']): Row[] =>
  rows(db, 'SELECT run_id, session_id, step, role FROM score_entries')

/** What holds for a run with helpers, whatever happened: the rules of `checkSeen`, for each session instead of each run. */
export function checkHelpers(
  db: ToolsWorld['db'],
  seen: readonly Seen[],
  wrong: readonly string[],
) {
  expect(wrong).toEqual([])
  const lanes = new Map(
    entries(db)
      .filter(({ role }) => role === 'assistant')
      .map((row) => [`${row['run_id']}:${row['step']}`, String(row['session_id'])]),
  )
  const stopped = new Set<string>()
  const started = new Set<string>()
  const last = new Map<string, number>()
  for (const each of seen) {
    if (each.what === 'stop') stopped.add(each.runId)
    if (each.what === 'request') {
      expect(stopped.has(each.runId)).toBe(false)
      wellFormed(each.request)
    }
    if (each.what !== 'start') continue
    expect(stopped.has(each.runId)).toBe(false)
    expect(started.has(each.id)).toBe(false)
    started.add(each.id)
    const [n, call] = each.id
      .slice(each.runId.length + 1)
      .split(':')
      .map(Number) as [number, number]
    // The step is one of exactly one session, and was stored before its first tool.
    const lane = lanes.get(`${each.runId}:${n}`)
    expect(lane).toBeDefined()
    expect(n * 100 + call).toBeGreaterThan(last.get(lane!) ?? 0)
    last.set(lane!, n * 100 + call)
  }
  const numbers = rows(
    db,
    "SELECT run_id, step, count(*) AS n FROM score_entries WHERE role = 'assistant' AND step IS NOT NULL GROUP BY run_id, step",
  )
  for (const { n } of numbers) expect(n).toBe(1)
}
