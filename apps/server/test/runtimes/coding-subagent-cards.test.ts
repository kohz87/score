import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { activityParts } from '../../src/domain/message-runs-cards.ts'
import { attachRunMessage } from '../../src/domain/message-runs-turns.ts'
import { subagentRowsOf } from '../../src/domain/subagent-rows.ts'
import type { Observation } from '../../src/hub/ingest.ts'
import { createLongClaudeParser } from '../../src/runtimes/coding/long-work/long-parser.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import { eventObservation } from '../../src/runtimes/coding/translate-events.ts'
import { terminalObservation } from '../../src/runtimes/coding/translate-terminal.ts'
import { newTranslation, type TerminalInfo } from '../../src/runtimes/coding/translate-types.ts'
import { NOW, storeRun } from '../engines/engines-helpers.ts'
import { copyOf, engineSuite, turnFor } from '../score/engine-helpers.ts'
import { FIXTURES } from './coding-fixtures.ts'

// NEW RB-14: the card "Subagents", the step in the reply and Work status say the same of an agent of Claude Code's own: it works until
// the program says that it ended, not until the call that started it did.

engineSuite()

type Line = Record<string, unknown>
const LATER = new Date(Date.parse(NOW) + 10_000).toISOString()
type State = 'running' | 'done' | 'failed'

/** A turn of a chat that hears the program line by line. */
function turn(id = 'run-1', db = copyOf().db) {
  const { turnId } = turnFor(db)
  storeRun(db, id, 'builder', 'claude-code')
  db.tx((sqlite) => attachRunMessage(sqlite, turnId, id, NOW))
  const job = String(db.sqlite.prepare('SELECT job_id FROM message_runs WHERE run_id = ?').get(id)!['job_id']) // prettier-ignore
  const translation = newTranslation(id, 'builder', job)
  const work = new WorkState(id)
  const parser = createLongClaudeParser('/work', {
    record: (value) => void work.record(value, LATER),
    result: () => undefined,
  })
  let n = 0
  const apply = (observation: Observation) =>
    db.tx((sqlite) =>
      observation.apply({ sqlite, now: LATER } as Parameters<Observation['apply']>[0]),
    )
  const card = () =>
    subagentRowsOf(db.sqlite, job)
      .filter((row) => row.id.startsWith(`${id}:`))
      .map(({ id: row, state }) => [row.slice(id.length + 1), state] as const)
  return {
    db,
    card,
    hear(...lines: Line[]) {
      for (const line of lines) {
        for (const event of parser.parse(JSON.stringify(line))) apply(eventObservation(translation, event, n++)) // prettier-ignore
      }
      return card().map(([, state]) => state)
    },
    /** What the step in the reply says of each, in the order of the card. */
    steps: () =>
      activityParts(db.sqlite, id)
        .parts.flatMap((part) =>
          part.kind === 'tool' && part.subagent ? [[part.callId!, part.subagent.status]] : [],
        )
        .sort(([a], [b]) => (a! < b! ? -1 : 1))
        .map(([, status]) => status as State),
    /** Work status, which has a word of its own for one that was stopped. */
    work: (): State[] =>
      work.value(LATER).agents.map(({ state }) => (state === 'stopped' ? 'failed' : state)),
    /** `as`: how a restart of Score knows the run, which may name no job. */
    end(status: TerminalInfo['status'], as = translation) {
      work.end(LATER, status === 'completed')
      apply(terminalObservation(as, { status, output: 'Done.', costKind: 'estimated' }))
      return card().map(([, state]) => state)
    },
  }
}

const system = (subtype: string, more: Line): Line => ({ type: 'system', subtype, ...more })
const uses = (id: string): Line => ({
  type: 'assistant',
  message: {
    content: [{ type: 'tool_use', id, name: 'Agent', input: { description: 'Look around', prompt: 'Look.' } }],
  },
}) // prettier-ignore
const begins = (id: string, isBehind: boolean) =>
  system('task_started', {
    ...{ task_id: `task-${id}`, tool_use_id: id, description: 'Look around' },
    ...{ task_type: 'local_agent', is_backgrounded: isBehind },
  })
const answers = (id: string, isError = false): Line => ({
  type: 'user',
  message: {
    content: [{ type: 'tool_result', tool_use_id: id, content: 'Launched, or its report.', is_error: isError }],
  },
}) // prettier-ignore
const updated = (id: string, status: string) =>
  system('task_updated', { task_id: `task-${id}`, patch: { status } })
const told = (id: string, status: string) =>
  system('task_notification', {
    ...{ task_id: `task-${id}`, tool_use_id: id, status, summary: 'over', output_file: '/nowhere' },
    usage: { total_tokens: 900, tool_uses: 2, duration_ms: 4000 },
  })

test('one in the background works on after its call has ended, until its own end', () => {
  for (const [end, state] of [
    ['completed', 'done'],
    ['failed', 'failed'],
    ['killed', 'failed'],
  ] as const) {
    const it = turn()
    expect(it.hear(uses('a'), begins('a', true), answers('a'))).toEqual(['running'])
    expect([it.steps(), it.work()]).toEqual([['running'], ['running']])
    expect(it.hear(updated('a', end)), end).toEqual([state])
    expect([it.steps(), it.work()]).toEqual([[state], [state]])
    expect(it.hear(told('a', end === 'killed' ? 'stopped' : end))).toEqual([state])
    expect(it.end('completed')).toEqual([state])
  }
})

test('one that the turn waits for ends with its own word, before its call does', () => {
  const it = turn()
  expect(it.hear(uses('a'), begins('a', false))).toEqual(['running'])
  expect(it.hear(updated('a', 'completed'))).toEqual(['done'])
  expect(it.hear(told('a', 'completed'), answers('a'))).toEqual(['done'])
  expect([it.steps(), it.work()]).toEqual([['done'], ['done']])
})

test('one whose program tells nothing of it, or whose call fails, ends with its call', () => {
  const it = turn()
  expect(it.hear(uses('a'), answers('a'))).toEqual(['done'])
  expect(turn().hear(uses('a'), begins('a', true), answers('a', true))).toEqual(['failed'])
})

test.each([
  ['completed', 'done'],
  ['cancelled', 'failed'],
  ['failed', 'failed'],
  ['interrupted', 'failed'],
] as const)('one that never told its end, after a turn that is %s, is %s everywhere', (status, state) => {
  const it = turn()
  it.hear(uses('a'), begins('a', true), answers('a'), uses('b'), begins('b', true), answers('b'))
  expect(it.hear(updated('b', 'failed'))).toEqual(['running', 'failed'])
  expect(it.end(status)).toEqual([state, 'failed'])
  expect([it.steps(), it.work()]).toEqual([[state, 'failed'], [state, 'failed']])
}) // prettier-ignore

test('it ends too when the turn is known by its run alone, as after a restart of Score', () => {
  const it = turn()
  it.hear(uses('a'), begins('a', true), answers('a'))
  expect(it.end('interrupted', newTranslation('run-1', 'builder', null))).toEqual(['failed'])
  expect(it.steps()).toEqual(['failed'])
})

test('the end of a turn leaves an agent of another turn at work', () => {
  const one = turn()
  one.hear(uses('a'), begins('a', true), answers('a'))
  // Also when the name of one run begins like the other's.
  for (const id of ['run-2', 'run', 'run-10']) turn(id, one.db).end('completed')
  expect(one.card()).toEqual([['a', 'running']])
})

const RECORDED = ['subagents', 'side-by-side', 'worktree-base', 'worktrees', 'worktrees-background']
test.each(['claude-subagent', ...RECORDED.map((name) => `long-work/${name}`)])(
  'as the real program told it (%s): the card and the step say the same at every line, and in the end that all are done',
  (name) => {
    const lines = readFileSync(`${FIXTURES}${name}.jsonl`, 'utf8').trim().split('\n')
    const it = turn()
    let sawOneWork = false
    for (const text of lines) {
      const line = JSON.parse(text) as Line
      if (!('type' in line) || '_sent' in line) continue
      it.hear(line)
      const steps = it.steps()
      // Before the program says that it began there is only the call.
      if (steps.length === it.card().length) expect(it.card().map(([, state]) => state)).toEqual(steps)
      if (name.startsWith('long-work')) expect(it.work().sort()).toEqual([...steps].sort())
      sawOneWork ||= steps.includes('running')
    }
    expect(sawOneWork).toBe(true)
    expect(new Set(it.steps())).toEqual(new Set(['done']))
    expect(new Set(it.card().map(([, state]) => state))).toEqual(new Set(['done']))
  },
) // prettier-ignore

test('in any order in which several agents work and end, the three say the same, and none works on after the turn', () => {
  const agent = fc.record({
    isBehind: fc.boolean(),
    end: fc.constantFrom('completed', 'failed', 'killed', null),
    isTold: fc.boolean(),
    isError: fc.boolean(),
  })
  const { db } = copyOf()
  let n = 0
  fc.assert(
    fc.property(
      fc.array(agent, { minLength: 1, maxLength: 3 }),
      fc.infiniteStream(fc.nat(2)),
      fc.constantFrom('completed', 'cancelled', 'failed', 'interrupted'),
      (agents, order, status) => {
        const it = turn(`any-${n++}`, db)
        const left = agents.map(({ isBehind, end, isTold, isError }, at) => {
          const id = `agent-${at}`
          const over = end === null ? [] : [updated(id, end), ...(isTold ? [told(id, end === 'killed' ? 'stopped' : end)] : [])] // prettier-ignore
          // Only a call that is waited for fails after its agent began.
          const answer = answers(id, isError && !isBehind && end !== 'completed')
          return [uses(id), begins(id, isBehind), ...(isBehind ? [answer, ...over] : [...over, answer])] // prettier-ignore
        })
        const same = () => {
          const steps = it.steps()
          if (steps.length === it.card().length) expect(it.card().map(([, one]) => one)).toEqual(steps) // prettier-ignore
          return steps
        }
        for (const which of order) {
          const open = left.filter((lines) => lines.length > 0)
          if (open.length === 0) break
          it.hear(open[which % open.length]!.shift()!)
          const steps = same()
          // The work status hears of an agent's end only from the agent's own records.
          if (agents.every(({ isError, end }) => !isError || end !== null))
            expect(it.work().sort()).toEqual([...steps].sort())
        }
        it.end(status)
        expect(same()).not.toContain('running')
        expect(it.card().map(([, one]) => one)).not.toContain('running')
        expect(it.work()).not.toContain('running')
      },
    ),
    { numRuns: 60 },
  )
}, 60_000)
