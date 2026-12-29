import { afterEach, expect, test } from 'vitest'
import { TOO_FAST } from '../../src/runtimes/coding/launch-pace.ts'
import { ask, said, seen, world, type End, type World } from './work-helpers.ts'

// docs/bugs/v2.md GR-3: the last round had no limit, and what was given again skipped the brake.

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const last = (rounds = 1) =>
  world({ end: { kind: 'rounds', rounds } }, true, [], { members: ['atlas', 'birch'] })
const view = () => seen(w).view
async function until(end: () => End, most = 200) {
  let n = 0
  for (; n < most && view().state === 'running'; n += 1) await w.end(end())
  return n
}

test('the last round ends after two turns of each too, and the end says what is open', async () => {
  w = await last()
  // Both only ever give it on.
  const to = () => (w.now()!.agent === 'atlas' ? 'birch' : 'atlas')
  expect(await until(() => ({ changes: true, reply: ask(to(), 'Look at the menu') }))).toBe(4)
  expect(view().ended).toMatchObject({ outcome: 'not_met' })
  expect(view().ended?.note).toMatch(/^The one round is used up\. Still open: .*“Look at the menu”/)
})

test('three rounds with two agents have twelve turns, whatever they want', async () => {
  w = await last(3)
  const reply = () => (w.now()!.agent === 'atlas' ? ask('birch', 'Again') : said('Looked.'))
  expect(await until(() => ({ changes: true, reply: reply() }))).toBeLessThanOrEqual(12)
  expect(view()).toMatchObject({ state: 'ended', round: 3 })
})

test('a question and words that come too late are named, and nobody is asked for nothing', async () => {
  w = await world({ added: [], end: { kind: 'rounds', rounds: 1 } })
  await w.end({ reply: said('', { ask: 'May I?' }) })
  expect(view().paused?.reason).toBe('asks')
  await w.goOn()
  await w.say('And in green')
  await w.end({ reply: said('', { ask: 'Which green?' }) })
  expect(view()).toMatchObject({ state: 'ended', paused: null })
  expect(view().ended?.note).toBe(
    'The one round is used up. Still open: atlas’s question to you “Which green?”. Nobody read what you wrote last.',
  )
})

test('trouble with the files ends with the turns too', async () => {
  w = await world({ added: [], end: { kind: 'rounds', rounds: 1 } })
  Object.assign(w.copy, { trouble: 'A merge stands open.' })
  await w.end({ changes: true })
  expect(view().state).toBe('running')
  await w.end({ changes: true })
  expect(view()).toMatchObject({ state: 'ended', paused: null, ended: { outcome: 'not_met' } })
  expect(view().ended?.note).toContain('A merge stands open.')
})

const CUT: End = { status: 'failed', error: 'Stopped after 30 minutes', reply: '' }
test('a turn that is cut each time is given again five times, then the person is asked', async () => {
  w = await last(3)
  expect(await until(() => CUT)).toBe(5)
  expect(view().paused).toMatchObject({
    reason: 'brake',
    note: 'atlas has had 5 turns in this round that came to nothing: no file changed, no commit and no answer that Score could use.',
  })
  // “Go on” begins to count anew, and what was cut is no turn of the round.
  await w.goOn()
  expect(await until(() => CUT)).toBe(5)
  await w.goOn()
  await w.end({ changes: true, reply: said('All of it.', { nothing_left: true }) })
  expect(view().ended?.outcome).toBe('met')
})

test('Score’s own pace isn’t the agent’s fault: it waits, but not for ever', async () => {
  w = await last(3)
  let n = 0
  for (; n < 100 && view().state === 'running'; n += 1) {
    await w.end({ status: 'failed', error: TOO_FAST, reply: '' })
    w.clock.at += 10 * 60_000
    await w.look()
  }
  expect([n, view().paused]).toMatchObject([60, { reason: 'brake', note: 'Score has given 60 turns in round 1, the most without asking you.' }]) // prettier-ignore
})

test('whoever takes over in a full round of the last one gets no turn more', async () => {
  w = await last()
  await w.end({ changes: true, reply: ask('birch') })
  await w.end({ reply: said('Looked.') })
  await w.end({ changes: true, reply: ask('birch') })
  await w.leave('atlas')
  await w.takeOver('birch')
  for (let n = 0; n < 5 && view().state === 'running'; n += 1) await w.end({ changes: true })
  expect(view().state).toBe('ended')
  expect(w.begun.length).toBeLessThanOrEqual(5)
})
