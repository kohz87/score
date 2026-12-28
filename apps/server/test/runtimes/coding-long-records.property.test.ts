import { readdirSync, readFileSync } from 'node:fs'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ClaudeHost, SETTLE_MS } from '../../src/runtimes/coding/long-work/host.ts'
import { createLongClaudeParser } from '../../src/runtimes/coding/long-work/long-parser.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import type { CodingEvent } from '../../src/runtimes/coding/types.ts'
import { FIXTURES } from './coding-fixtures.ts'

// LW-2 over the recordings of the real Claude Code: whole, and with records lost or in another order.

type Rec = Record<string, unknown>
const FOLDER = `${FIXTURES}long-work/`
const names = readdirSync(FOLDER).map((file) => file.replace('.jsonl', ''))
const all = (name: string): Rec[] =>
  readFileSync(`${FOLDER}${name}.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => JSON.parse(line) as Rec)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Plays the records to a host that knows the ids the recording's host used, and says when it closed the input. */
async function play(records: Rec[], pauseMs = 0) {
  const written: Rec[] = []
  let closedAt: number | null = null
  let ends = 0
  const host = new ClaudeHost({ asker: () => Promise.resolve({ behavior: 'allow' }) })
  const ids: string[] = []
  const input = {
    write: (text: string) => written.push(JSON.parse(text) as Rec) > 0,
    end: () => {
      ends += 1
      closedAt = at
    },
  }
  const parser = createLongClaudeParser('/work', {
    record: (value) => host.record(value),
    result: () => host.result(),
  })
  const work = new WorkState('run')
  const events: CodingEvent[] = []
  const reads: number[] = []
  let at = 0
  const real = new Map<string, string>()
  for (const record of records) {
    at += 1
    const sent = record._sent as Rec | string | undefined
    if (sent !== undefined) {
      if (typeof sent === 'object' && sent.type === 'user') {
        const text = String((sent.message as Rec).content)
        const n = ids.length
        let id: string
        if (n === 0) {
          id = (JSON.parse(host.first(text)) as Rec).uuid as string
          host.attach(input)
        } else {
          reads[n] = 0
          const went = host.say(text, () => (reads[n] = (reads[n] ?? 0) + 1))
          id = went ? (written.at(-1)!.uuid as string) : 'not sent'
        }
        ids.push(id)
        real.set(sent.uuid as string, id)
      }
      continue
    }
    let line = JSON.stringify(record)
    for (const [theirs, ours] of real) line = line.replaceAll(theirs, ours)
    events.push(...parser.parse(line))
    work.record(JSON.parse(line), '2026-01-01T00:00:00.000Z')
    // The answers to its questions go out.
    for (let n = 0; n < 5; n += 1) await Promise.resolve()
    if (pauseMs) vi.advanceTimersByTime(pauseMs)
  }
  vi.advanceTimersByTime(SETTLE_MS)
  const results = [...(parser.finish?.() ?? []), ...(parser.finish?.() ?? [])]
  host.end()
  return {
    ...{ events, results, loss: parser.lossReason?.() ?? null, written, closedAt, ends, reads },
    ...{ at, work },
  }
}

const ANSWERS: Record<string, string | RegExp> = {
  background: 'ended.',
  'long-background': /./,
  message: 'LATER READ.',
  stop: 'still here.',
  subagents: /./,
  resumed: /walnut/i,
  'worktrees-background': /./,
}
test.each(names)(
  '%s: one answer, nothing lost, and the input is closed once at the end',
  async (name) => {
    const { events, results, loss, closedAt, ends, at } = await play(all(name))
    expect(loss).toBeNull()
    expect(events.filter((event) => event.kind === 'result')).toEqual([])
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ ok: true, verdict: { eligible: true } })
    const answer = ANSWERS[name]
    if (answer) expect((results[0] as { text: string }).text).toMatch(answer)
    expect(ends).toBe(1)
    expect(closedAt).toBe(at)
  },
)

test('usage: every result counts its own turn, the totals of the session are the last ones', async () => {
  const usage = (await play(all('background'))).events.filter((event) => event.kind === 'usage')
  expect(usage).toHaveLength(2)
  expect(usage[1]).toMatchObject({
    inputTokens: 41515 + 21297,
    outputTokens: 128,
    costUsd: 0.00183037,
  })
})

test('a message is read once, and the program’s own order is kept', async () => {
  expect((await play(all('message'))).reads.slice(1)).toEqual([1, 1])
})

test('each question gets one answer, with the reason read from it', () => {
  const asked: unknown[] = []
  const host = new ClaudeHost({
    asker: (question) => {
      asked.push(question.why)
      return Promise.resolve({ behavior: 'allow' })
    },
  })
  host.attach({ write: () => true, end: () => undefined })
  const requests = all('asks').filter((one) => one.type === 'control_request')
  for (const record of [...requests, ...requests]) host.record(record)
  expect(asked).toHaveLength(8)
  expect(asked).toContainEqual({ kind: 'hook', words: 'The project wants a person to look.' })
  host.end()
})

test('Stop: every open task by its name, then the turn, and closed as soon as nothing is left', () => {
  const written: Rec[] = []
  let ended = false
  const host = new ClaudeHost({ asker: null })
  host.first('x')
  host.attach({
    write: (text) => written.push(JSON.parse(text) as Rec) > 0,
    end: () => {
      ended = true
    },
  })
  const tasks = (ids: string[]) =>
    host.record({
      ...{ type: 'system', subtype: 'background_tasks_changed' },
      tasks: ids.map((id) => ({ task_id: id })),
    })
  tasks(['a', 'b'])
  host.stop()
  host.stop()
  expect(written.map((one) => one.request)).toEqual([
    { subtype: 'stop_task', task_id: 'a' },
    { subtype: 'stop_task', task_id: 'b' },
    { subtype: 'interrupt' },
  ])
  expect(host.say('late')).toBe(false)
  host.record({ type: 'system', subtype: 'session_state_changed', state: 'idle' })
  vi.advanceTimersByTime(0)
  expect(ended).toBe(false)
  tasks([])
  vi.advanceTimersByTime(0)
  expect(ended).toBe(true)
})

test('LW2-h: lost, doubled or in another order: one end at most, and an answer never hides work after it', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...names),
      fc.array(fc.tuple(fc.nat(200), fc.nat(200), fc.constantFrom('swap', 'drop', 'double')), {
        maxLength: 6,
      }),
      fc.constantFrom(0, 400, 2_000),
      async (name, changes, pauseMs) => {
        // The first line is what starts the program.
        const [start, ...records] = all(name)
        for (const [from, to, kind] of changes) {
          const a = from % records.length
          const b = to % records.length
          if (kind === 'swap') [records[a], records[b]] = [records[b]!, records[a]!]
          else if (kind === 'drop' && records.length > 1) records.splice(a, 1)
          else records.splice(b, 0, records[a]!)
        }
        const { events, results, loss, ends, reads } = await play([start!, ...records], pauseMs)
        expect(events.filter((event) => event.kind === 'result')).toEqual([])
        expect(results.length).toBeLessThanOrEqual(1)
        expect(ends).toBeLessThanOrEqual(1)
        expect(reads.slice(1).every((count) => count <= 1)).toBe(true)
        const seen = records.filter((one) => !('_sent' in one))
        // One that only takes note of what was open at a kill is no answer (LW2-1).
        const noted = (one: Rec) => one.num_turns === 0 && one.origin !== undefined
        const last = seen.findLastIndex((one) => one.type === 'result' && !noted(one))
        const after = seen
          .slice(last + 1)
          .some((one) => (one.type === 'assistant' || one.type === 'user') && one.isReplay !== true)
        if (last !== -1 && after) expect(loss).not.toBeNull()
      },
    ),
    { numRuns: 400 },
  )
})

test('LW1-b: the input stays open while a task, a message, a question or a card is open', () => {
  const Step = fc.oneof(
    fc.record({ do: fc.constant('state' as const), to: fc.constantFrom('running', 'idle') }),
    fc.record({ do: fc.constant('tasks' as const), n: fc.nat(2) }),
    fc.record({ do: fc.constant('say' as const) }),
    fc.record({ do: fc.constant('read' as const) }),
    fc.record({ do: fc.constant('done' as const) }),
    fc.record({ do: fc.constant('cards' as const), open: fc.boolean() }),
    fc.record({ do: fc.constant('result' as const) }),
    fc.record({ do: fc.constant('wait' as const), ms: fc.constantFrom(5, 500, 1_000, 3_000) }),
  )
  fc.assert(
    fc.property(fc.array(Step, { maxLength: 40 }), (steps) => {
      const now = { state: '', tasks: 0, cards: false, results: 0, over: false }
      const open: string[] = []
      const host = new ClaudeHost({ asker: null })
      open.push((JSON.parse(host.first('go')) as Rec).uuid as string)
      let sent = ''
      host.attach({
        write: (text) => {
          sent = (JSON.parse(text) as Rec).uuid as string
          return true
        },
        end: () => {
          expect(now.over).toBe(false)
          now.over = true
          expect(now.results).toBeGreaterThan(0)
          expect(now.cards).toBe(false)
          if (now.state !== '')
            expect({ state: now.state, tasks: now.tasks, open }).toEqual({
              ...{ state: 'idle', tasks: 0, open: [] },
            })
        },
      })
      const life = (id: string, state: string) =>
        host.record({ type: 'command_lifecycle', command_uuid: id, state })
      for (const step of steps) {
        if (step.do === 'state') {
          now.state = step.to
          host.record({ type: 'system', subtype: 'session_state_changed', state: step.to })
        } else if (step.do === 'tasks') {
          now.tasks = step.n
          const tasks = Array.from({ length: step.n }, (_, n) => ({ task_id: `t${n}` }))
          host.record({ type: 'system', subtype: 'background_tasks_changed', tasks })
        } else if (step.do === 'say') {
          const went = host.say('more')
          expect(went).toBe(!now.over)
          if (went) open.push(sent)
        } else if (step.do === 'read' && open[0]) life(open[0], 'started')
        else if (step.do === 'done' && open[0]) life(open.shift()!, 'completed')
        else if (step.do === 'cards') {
          now.cards = step.open
          host.cardsOpen(step.open)
        } else if (step.do === 'result') {
          now.results += 1
          host.result()
        } else if (step.do === 'wait') vi.advanceTimersByTime(step.ms)
      }
      host.end()
    }),
    { numRuns: 500 },
  )
})

test('what it does: steps, commands and its own agents, read from the recordings', async () => {
  const at = '2026-01-01T00:00:00.000Z'
  expect((await play(all('steps'))).work.value(at).steps).toMatchObject([
    { id: '1', text: 'Write two.txt with the word two', state: 'done' },
    { id: '2', state: 'done' },
    { id: '3', state: 'done' },
  ])
  expect((await play(all('background'))).work.value(at).commands).toMatchObject([
    { id: 'task-1', text: 'node slow.mjs 8 later', state: 'done', exitCode: 0 },
  ])
  // A command in front is a step like any other, however long it takes.
  expect((await play(all('long-front'))).work.value(at).commands).toEqual([])
  const { agents } = (await play(all('subagents'))).work.value(at)
  expect(agents).toHaveLength(2)
  expect(agents[0]).toMatchObject({
    ...{ name: 'Run listed bash commands', kind: 'general-purpose', state: 'done', doing: null },
  })
  expect(agents[0]!.tokens).toBeGreaterThan(12_000)
  const cut = (await play(all('background').slice(0, 12))).work
  expect(cut.value(at).commands[0]!.state).toBe('running')
  cut.end(at)
  expect(cut.value(at)).toMatchObject({ state: 'ended', commands: [{ state: 'stopped' }] })
})
