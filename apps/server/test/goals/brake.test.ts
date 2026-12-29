import { afterEach, expect, test } from 'vitest'
import { saveCodingQuota } from '../../src/runtimes/coding/store.ts'
import { ask, said, seen, world, type End, type World } from './work-helpers.ts'

// docs/bugs/v2.md NEW GR-12: with Long work off a turn ends after 30 minutes. A goal of 14 hours has 28 of those in one round, and it
// stood still after the fifth, although each had changed files.

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const HOUR = 3_600_000
const goal = (more = {}) =>
  world({ end: { kind: 'rounds', rounds: 3 }, goOnAfterReset: true, ...more }, true, [], { members: ['atlas', 'birch'] }) // prettier-ignore
const view = () => seen(w).view
const cut = (more: End = {}): End => ({ status: 'failed', error: 'Stopped after 30 minutes', reply: '', ...more }) // prettier-ignore
async function cuts(times: number, more: (n: number) => End = () => ({})) {
  let n = 0
  for (; n < times && view().state === 'running'; n += 1) await w.end(cut(more(n)))
  return n
}

test('fourteen hours of turns that are cut, each with files changed, go on by themselves', async () => {
  w = await goal()
  await w.end({ changes: true, reply: ask('birch') })
  expect(await cuts(28, () => ({ changes: true }))).toBe(28)
  expect(view()).toMatchObject({ state: 'running', round: 1, paused: null })
  await w.end({ changes: true, reply: said('Did it.') })
  expect(w.now()?.agent).toBe('atlas')
})

test('a commit or an answer is something too', async () => {
  w = await goal()
  expect(await cuts(8, (n) => (Object.assign(w.copy, { commit: `c${n}` }), {}))).toBe(8)
  expect(await cuts(8, () => ({ reply: 'The menu is next.' }))).toBe(8)
  expect(view().state).toBe('running')
})

test('five that came to nothing pause it, however many others there were, and it says what was counted', async () => {
  w = await goal()
  expect(await cuts(13, (n) => ({ changes: n % 3 !== 0 }))).toBe(13)
  expect(view().paused).toMatchObject({
    reason: 'brake',
    note: 'atlas has had 5 turns in this round that came to nothing: no file changed, no commit and no answer that Score could use.',
  })
})

test('sixty turns are the most of a round, and the words are true again after “Go on”', async () => {
  w = await goal()
  expect(await cuts(100, () => ({ changes: true }))).toBe(60)
  const note = 'Score has given 60 turns in round 1, the most without asking you.'
  expect(view().paused).toMatchObject({ reason: 'brake', note })
  await w.goOn()
  expect(await cuts(100, () => ({ changes: true }))).toBe(60)
  expect(view().paused?.note).toBe('Score has given 60 turns in round 1 since you pressed “Go on”, the most without asking you.') // prettier-ignore
})

/** The plan is used up, and resets after five hours. */
async function limit() {
  const at = (ms: number) => new Date(w.clock.at + ms).toISOString()
  saveCodingQuota(w.sqlite, w.now()!.agent, {
    ...{ runtime: 'codex', source: 'log', seenAt: at(0) },
    windows: [{ name: '5 hours', usedPercent: 100, resetsAt: at(5 * HOUR) }],
  })
  await w.end({ status: 'failed', reply: '', error: 'You’ve hit your usage limit.' })
  expect([view().state, w.now()]).toEqual(['running', null])
  w.clock.at += 5 * HOUR + 61_000
  await w.look()
}

test('waiting for the plan counts for nothing, however often it is used up in one round', async () => {
  w = await goal()
  for (let n = 0; n < 70; n += 1) await limit()
  expect(view()).toMatchObject({ state: 'running', round: 1, paused: null })
  expect(w.now()?.agent).toBe('atlas')
  // Neither do they come on top of the others.
  expect(await cuts(4)).toBe(4)
  await limit()
  expect(view().state).toBe('running')
  await cuts(1)
  expect(view().paused?.note).toMatch(/^atlas has had 5 turns/)
  await w.goOn()
  await limit()
  expect(await cuts(100, () => ({ changes: true }))).toBe(60)
  expect(view().paused?.note).toMatch(/Turns that only met your plan’s limit aren’t counted\.$/)
})
