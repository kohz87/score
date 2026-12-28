import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type {
  UnitLaunchRequest,
  UnitOutcome,
  UnitRun,
} from '../../src/runtimes/coding/unit-backend-types.ts'
import {
  afterEachHarness,
  backend,
  beforeEachHarness,
  coding,
  replies,
  runs,
  say,
} from './coding-units-runtime-helpers.ts'
import { answer, begin, cards, count } from './coding-long-helpers.ts'

// LW-2: fourteen hours of a made-up Claude Code, on a clock that is made up too.

const HOUR = 3_600_000
interface Shape {
  hours: number
  stepsAnHour: number
  /** Without a word, at the end of each hour. */
  silentMs: number
}

/** Steps at even times, each asked for; a command in the background each hour, with a turn of its own at its end. */
const programOf =
  (shape: () => Shape) =>
  (options: UnitLaunchRequest): UnitRun => {
    const { hours, stepsAnHour, silentMs } = shape()
    let n = 0
    let first = ''
    let open = true
    let stopped: string | null = null
    const answers = new Map<string, (allowed: boolean) => void>()
    let ended: (value: UnitOutcome) => void = () => undefined
    const done = new Promise<UnitOutcome>((resolve) => {
      ended = resolve
    })
    const send = async (record: object) => {
      n += 1
      for (const event of options.parser.parse(JSON.stringify(record))) await options.onEvent(event)
    }
    const system = (subtype: string, rest: object = {}) =>
      send({ type: 'system', subtype, ...rest })
    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    const result = (text: string, input: number) =>
      send({
        ...{ type: 'result', subtype: 'success', is_error: false, num_turns: 1, result: text },
        usage: { input_tokens: input, output_tokens: 1 },
      })
    const step = async (hour: number, at: number) => {
      const id = `toolu_${hour}_${at}`
      const input = { command: 'du -sh build' }
      const content = [{ type: 'tool_use', id, name: 'Bash', input }]
      await send({ type: 'assistant', message: { content }, parent_tool_use_id: null })
      const allowed = new Promise<boolean>((resolve) => answers.set(id, resolve))
      const request = { subtype: 'can_use_tool', tool_name: 'Bash', input, tool_use_id: id }
      await send({
        ...{ type: 'control_request', request_id: id },
        request: { ...request, decision_reason_type: 'other' },
      })
      const said = await allowed
      await pause(HOUR / stepsAnHour)
      const answered = [{ type: 'tool_result', tool_use_id: id, content: said ? 'ran' : 'refused' }]
      await send({ type: 'user', message: { content: answered }, parent_tool_use_id: null })
      if (!said) throw new Error('a step was refused')
    }
    const play = async () => {
      await system('init', { session_id: 'made-up', model: 'made-up' })
      await send({ type: 'command_lifecycle', command_uuid: first, state: 'started' })
      for (let hour = 0; hour < hours; hour += 1) {
        await system('session_state_changed', { state: 'running' })
        const task = { task_id: `bg${hour}`, task_type: 'local_bash', description: 'pnpm test' }
        await system('background_tasks_changed', { tasks: [task] })
        for (let at = 0; at < stepsAnHour; at += 1) await step(hour, at)
        const last = hour === hours - 1
        await result(`hour ${hour + 1}`, 1)
        await system('session_state_changed', { state: 'idle' })
        if (!last) await pause(silentMs)
        await system('background_tasks_changed', { tasks: [] })
      }
      await send({ type: 'command_lifecycle', command_uuid: first, state: 'completed' })
    }
    options.long?.({
      write: (text) => {
        const { type, response } = JSON.parse(text)
        if (type === 'control_response')
          answers.get(response.request_id)?.(response.response.behavior === 'allow')
        return true
      },
      end: () => {
        open = false
        ended({
          ...{ exitCode: 0, signal: null, stopped: null, stderr: '', refusal: null, launchId: '' },
          ...{ refusalCause: null, unit: '', released: true, leftovers: false, complete: true },
          ...{
            proven: true,
            proof: null,
            reasons: [],
            sawEvents: true,
            stats: options.parser.stats,
          },
        })
      },
    })
    first = JSON.parse(options.command.stdin).uuid
    expect(options.deadline).toBe('none')
    void play()
    return {
      stop: (reason?: string) => {
        stopped = reason ?? 'user'
        throw new Error(`stopped: ${stopped}, ${open}, ${n}`)
      },
      ...{ done, launchId: '' },
    }
  }

let shape: Shape
/** One long turn on a made-up clock. Its first question is answered with "always". */
async function play(
  next: Shape,
): Promise<{ run: ReturnType<typeof runs>[number]; tookMs: number }> {
  shape = next
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    shouldAdvanceTime: true,
  })
  try {
    const begun = Date.now()
    await say('@coder work on it')
    const open = () => cards().find((one) => one.status === 'pending')
    await vi.waitFor(() => expect(open()).toBeDefined(), { timeout: 15_000, interval: 20 })
    await answer(open()!.id, 'session')
    const breath = () => new Promise<void>((resolve) => setImmediate(resolve))
    const last = () => runs().at(-1)!
    for (let turns = 0; turns < 150_000 && !/completed|failed/.test(last().status); turns += 1) {
      await vi.advanceTimersByTimeAsync(5_000)
      await breath()
    }
    return { run: last(), tookMs: Date.now() - begun }
  } finally {
    vi.useRealTimers()
  }
}

beforeEach(async () => {
  await beforeEachHarness()
  await begin()
  // The unit itself needs a real clock.
  vi.spyOn(backend, 'launch').mockImplementation(programOf(() => shape))
})
afterEach(afterEachHarness)

test('fourteen hours: 280 questions, 14 results and long silences end in one answer', async () => {
  const hours = 14
  const { run, tookMs } = await play({ hours, stepsAnHour: 20, silentMs: HOUR / 4 })
  expect(run).toMatchObject({ status: 'completed', error: null, input_tokens: hours })
  expect(tookMs).toBeGreaterThan(hours * HOUR)
  expect(JSON.stringify(replies()[0]!.parts)).toContain('hour 14')
  // One card, whose "always" held to the end of the work and not longer.
  expect(cards()).toHaveLength(1)
  expect(count('coding_allows')).toBe(280)
  expect(count('coding_grants WHERE ended_at IS NULL')).toBe(0)
  expect(coding.workOf(run.id)).toMatchObject({ state: 'ended', commands: { length: hours } })
}, 120_000)

test('LW2-c, LW2-f: however long, often asking or silent, it ends by itself, and "always" with it', async () => {
  let turns = 0
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        hours: fc.integer({ min: 1, max: 16 }),
        stepsAnHour: fc.integer({ min: 1, max: 12 }),
        silentMs: fc.integer({ min: 0, max: 10 * HOUR }),
      }),
      async (next) => {
        turns += 1
        const { run, tookMs } = await play(next)
        expect(run).toMatchObject({ status: 'completed', error: null, input_tokens: next.hours })
        expect(tookMs).toBeGreaterThan(next.hours * HOUR + (next.hours - 1) * next.silentMs)
        // Each turn asked anew.
        expect(cards()).toHaveLength(turns)
        expect(count('coding_grants WHERE ended_at IS NULL')).toBe(0)
      },
    ),
    { numRuns: 4 },
  )
}, 240_000)
