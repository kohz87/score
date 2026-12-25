import { afterEach, beforeEach, expect, test } from 'vitest'
import { originOfTurn } from '../../src/domain/work/origin.ts'
import { taskWorld, type TaskWorld } from './tasks-at-work-helpers.ts'

// Decision 229: what began the first task of a chain began all of it, to its last turn.

let w: TaskWorld
beforeEach(() => void (w = taskWorld()))
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const HOUR = 3_600_000
const later = (ms = HOUR) => new Date(Date.parse(w.tick()) + ms).toISOString()
const after = (...ids: string[]) => ({ when: { after: ids, rule: 'ended' as const } })
/** The turn that works now, whose origin the program of a coding agent asks for; then it ends. */
async function work(): Promise<string> {
  await w.wake()
  w.dispatch()
  const [turn] = w.active()
  const origin = originOfTurn(w.db.sqlite, turn!.turnId)
  w.end(turn!, 'completed', 'Words.')
  await w.wake()
  return origin
}

test('five tasks after one with a time: each is the work of a schedule, not of the person', async () => {
  let last = w.create({ when: { at: later() } })
  for (let i = 0; i < 5; i += 1) last = w.create(after(last.id))
  w.h.skip(HOUR)
  const origins: string[] = []
  for (let i = 0; i < 6; i += 1) origins.push(await work())
  expect(origins).toEqual(Array(6).fill('schedule'))
})

test('several before it: the most careful one wins, in whatever order they end', async () => {
  for (const order of [
    ['outside', 'schedule', undefined],
    [undefined, 'schedule', 'outside'],
    ['schedule', undefined],
  ] as const) {
    const before = order.map((began) => w.create({ began }))
    const { id } = w.create(after(...before.map((one) => one.id)))
    const most = order.some((began) => began === 'outside') ? 'outside' : 'schedule'
    for (const began of order) expect(await work()).toBe(began ?? 'person')
    expect(await work(), order.join()).toBe(most)
    expect(w.task(id).began).toBe(most)
  }
})

test('a time of its own, a pause and a restart in between change nothing; a person who starts it does', async () => {
  const first = w.create({ began: 'outside' })
  const timed = w.create({ when: { at: later(), after: [first.id], rule: 'ended' } })
  const paused = w.create(after(first.id))
  const pressed = w.create({ assignee: 'reviewer', ...after(first.id) })
  w.act(paused.id, 'schedule')
  w.pause('reviewer', true)
  expect(await work()).toBe('outside')
  await w.restart()
  expect(w.task(pressed.id).began).toBe('outside')
  w.act(pressed.id, 'start_now')
  w.pause('reviewer', false)
  expect(w.task(pressed.id).began).toBeNull()
  expect(await work()).toBe('person')
  w.act(paused.id, 'unblock')
  expect(await work()).toBe('outside')
  w.h.skip(HOUR)
  expect(await work()).toBe('outside')
  expect(w.task(timed.id)).toMatchObject({ status: 'blocked', need: 'unclear' })
})

test('one that was over before it was waited for counts at the time; one that the person did again counts as theirs', async () => {
  const over = w.create({ began: 'outside' })
  expect(await work()).toBe('outside')
  const { id } = w.create({ when: { at: later(), after: [over.id], rule: 'ended' } })
  w.h.skip(HOUR)
  expect(await work()).toBe('outside')
  expect(w.task(id)).toMatchObject({ status: 'blocked', need: 'unclear' })

  const again = w.create({ began: 'outside' })
  w.pause('reviewer', true)
  const other = w.create({ assignee: 'reviewer' })
  const last = w.create(after(again.id, other.id))
  expect(await work()).toBe('outside')
  w.act(again.id, 'reopen')
  w.act(again.id, 'start')
  expect(await work()).toBe('person')
  w.pause('reviewer', false)
  expect(await work()).toBe('person')
  expect(await work()).toBe('person')
  expect(w.task(last.id).began).toBeNull()
})

test('words from outside go along too, over any number of tasks', async () => {
  const first = w.create({ roomId: 'team' })
  const second = w.create({ roomId: 'team', ...after(first.id) })
  const third = w.create({ roomId: 'team', ...after(second.id) })
  await w.wake()
  w.db.sqlite.prepare("INSERT INTO outside_words (kind, id, source) VALUES ('job', ?, 'strangers')").run(w.task(first.id).job_id) // prettier-ignore
  await work()
  await work()
  await w.wake()
  const marked = w.db.sqlite.prepare("SELECT 1 FROM outside_words WHERE kind = 'job' AND id = ? AND source = 'strangers'") // prettier-ignore
  expect(w.status(third.id)).toBe('running')
  expect(marked.get(w.task(third.id).job_id)).toBeDefined()
})
