import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { NoClock } from '../../src/runtimes/coding/asks/turn-clock.ts'
import { inputFrames } from '../../src/runtimes/coding/coding-socket-types.ts'
import { BackgroundPlaces, MOST_AT_ONCE } from '../../src/runtimes/coding/long-work/slots.ts'
import { outputOf } from '../../src/runtimes/coding/long-work/work-store.ts'
import { isPast, loadSpec, NO_DEADLINE } from '../../src/runtimes/coding/supervisor.mjs'
import { unitProperties } from '../../src/runtimes/coding/unit-launch.ts'

// LW-2: what no longer ends or blocks a long turn, and what still holds in one.

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-long-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('LW2-b: "no deadline" is never past, and nothing that only looks like it is taken for one', () => {
  fc.assert(
    fc.property(fc.maxSafeNat(), fc.maxSafeNat(), (deadline, now) => {
      expect(isPast(NO_DEADLINE, now)).toBe(false)
      expect(isPast(deadline, now)).toBe(now >= deadline)
    }),
  )
  // What Infinity becomes in a spec file is null, and that would compare as "already over".
  for (const odd of [
    Infinity,
    NaN,
    null,
    undefined,
    'never',
    JSON.parse(JSON.stringify([Infinity]))[0],
  ])
    expect(() => isPast(odd as number, 0)).toThrow('bad deadline')
})

test('a spec without a real deadline isn’t started', () => {
  const file = join(dir, 'spec.json')
  writeFileSync(file, JSON.stringify({ deadline: Infinity }))
  expect(() => loadSpec(file)).toThrow()
})

test('the unit has no end of its own either', () => {
  const of = (remainingTurnMs: number | 'none') =>
    unitProperties({ graceMs: 5_000, remainingTurnMs }).find((one) => one.includes('RuntimeMaxSec'))
  expect(of('none')).toBe('--property=RuntimeMaxSec=infinity')
  expect(of(60_000)).toBe('--property=RuntimeMaxSec=75s')
})

test('the clock of questions: any number at once and one after another, for any time', () => {
  const clock = new NoClock()
  for (let n = 0; n < 500; n += 1) {
    clock.pause()
    clock.pause()
    clock.resume()
    expect(clock.waits).toBe(true)
    clock.resume()
    expect(clock).toMatchObject({ waits: false, mayWait: Infinity })
  }
})

test('input for the supervisor comes in frames it takes, and whole', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'grapheme', maxLength: 200 }), fc.nat(700), (piece, times) => {
      const text = piece.repeat(times)
      const frames = inputFrames(text)
      for (const frame of frames) expect(JSON.stringify(frame).length).toBeLessThan(64 * 1024)
      const back = frames.map((frame) => Buffer.from(frame['data'] as string, 'base64'))
      expect(Buffer.concat(back).toString()).toBe(text)
    }),
    { numRuns: 50 },
  )
  expect(inputFrames(null)).toEqual([{ t: 'in-end' }])
})

// ---- three commands at once

const ask = (places: BackgroundPlaces, id: string, background = true) => {
  const { hooks } = places.hook() as { hooks: { command: string }[] }
  const input = { tool_use_id: id, tool_input: { command: 'x', run_in_background: background } }
  const { stdout, status } = spawnSync('sh', ['-c', hooks[0]!.command], {
    ...{ input: JSON.stringify(input), encoding: 'utf8' },
  })
  expect(status).toBe(0)
  return stdout === '' ? 'may' : JSON.parse(stdout).hookSpecificOutput
}
const system = (subtype: string, rest: object) => ({ type: 'system', subtype, ...rest })

test('a fourth command in the background is refused with a reason, until one has ended', () => {
  // A folder whose name a shell would read otherwise.
  const places = new BackgroundPlaces(join(dir, "it's $HOME; here"))
  for (let n = 0; n < MOST_AT_ONCE; n += 1) expect(ask(places, `call${n}`)).toBe('may')
  expect(ask(places, 'call3')).toMatchObject({
    permissionDecision: 'deny',
    permissionDecisionReason: expect.stringMatching(/^3 commands run in the background already/),
  })
  // One in front is never counted.
  expect(ask(places, 'front', false)).toBe('may')
  const started = { task_id: 'a', tool_use_id: 'call0', is_backgrounded: true }
  places.record(system('background_tasks_changed', { tasks: [{ task_id: 'a' }] }))
  places.record(system('task_started', started))
  expect(ask(places, 'call3')).not.toBe('may')
  places.record(system('background_tasks_changed', { tasks: [] }))
  expect(ask(places, 'call3')).toBe('may')
  // Told that it ended, and one that was refused by the person after the check.
  places.record(system('task_notification', { task_id: 'b', tool_use_id: 'call1' }))
  expect(ask(places, 'call4')).toBe('may')
  const refused = [{ type: 'tool_result', tool_use_id: 'call2', content: 'no' }]
  places.record({ type: 'user', message: { content: refused }, tool_use_result: 'Error: no' })
  expect(ask(places, 'call5')).toBe('may')
  // Of a call of its own agents it isn't told whether that runs on, only when it was refused.
  const of = (id: string, more = {}) => ({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x', ...more }] },
  })
  places.record(of('call3'))
  expect(ask(places, 'call6')).not.toBe('may')
  places.record(of('call3', { is_error: true }))
  expect(ask(places, 'call5b')).toBe('may')
  expect(ask(places, 'call6')).not.toBe('may')
  places.close()
  expect(readdirSync(dir)).toEqual([])
})

test('LW2-e: in any order of begins and ends never more than three, and a free place is given again', () => {
  let n = 0
  fc.assert(
    fc.property(fc.array(fc.option(fc.nat(2), { freq: 2 }), { maxLength: 9 }), (steps) => {
      n += 1
      const places = new BackgroundPlaces(join(dir, `places${n}`))
      const at: string[] = []
      for (const [step, ends] of steps.entries()) {
        const id = `call${step}`
        if (ends === null) {
          const may = ask(places, id) === 'may'
          expect(may).toBe(at.length < MOST_AT_ONCE)
          if (may) at.push(id)
        } else if (at.length > 0) {
          const [over] = at.splice(ends % at.length, 1)
          places.record(system('task_notification', { task_id: `of-${over}`, tool_use_id: over }))
        }
      }
      places.close()
    }),
    { numRuns: 15 },
  )
}, 30_000)

test('the check fails, so the command is refused: a folder that is gone', () => {
  const places = new BackgroundPlaces(join(dir, 'places'))
  places.close()
  const { hooks } = places.hook() as { hooks: { command: string; onFailure: string }[] }
  const input = JSON.stringify({ tool_use_id: 'a', tool_input: { run_in_background: true } })
  expect(spawnSync('sh', ['-c', hooks[0]!.command], { input }).status).not.toBe(0)
  expect(hooks[0]!.onFailure).toBe('block')
})

// ---- the output of a command

test('the end of a command’s output: only its own ordinary file, short, and without keys', () => {
  const file = join(dir, 'task-1.output')
  expect(outputOf(file, 'task-1')).toBeNull()
  writeFileSync(file, 'line\n')
  expect(outputOf(file, 'task-1')).toEqual({ text: 'line\n', cut: false })
  expect(outputOf(file, 'task-2')).toBeNull()
  const secret = `sk-ant-api03-${'a1B2'.repeat(20)}`
  writeFileSync(file, `${'x\n'.repeat(60_000)}API_KEY=${secret}\nlast\n`)
  const long = outputOf(file, 'task-1')!
  expect(long.cut).toBe(true)
  expect(Buffer.byteLength(long.text)).toBeLessThanOrEqual(8 * 1024)
  expect(long.text).toMatch(/last\n$/)
  expect(long.text).not.toContain('a1B2')
  const link = join(dir, 'task-3.output')
  symlinkSync(file, link)
  expect(outputOf(link, 'task-3')).toBeNull()
  mkdirSync(join(dir, 'task-4.output'))
  expect(outputOf(join(dir, 'task-4.output'), 'task-4')).toBeNull()
  expect(existsSync(file)).toBe(true)
})
