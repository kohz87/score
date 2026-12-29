import { goalTurns } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { endGoalsOf } from '../../src/domain/goals/at-work.ts'
import { turnsDone } from '../../src/domain/goals/work/store.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { AT, team } from './helpers.ts'
import { ask, block, said, seen, world, type World } from './work-helpers.ts'

// docs/bugs/v2.md NEW GR-11: a member who left stayed on the stored card, so the goal paused at the next round, and again at each "Go on".

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
/** Atlas starts; Birch and Dune are on the card too. */
async function three(orders = {}) {
  storeAgent({ sqlite: team() } as ScoreDb, 'dune', 'codex')
  const added = ['birch', 'dune']
  const members = ['atlas', ...added]
  return world({ end: { kind: 'rounds', rounds: 6 }, added, ...orders }, true, [], { members })
}
const view = () => seen(w).view
const on = () => view().agents.map(({ agentId }) => agentId)
const askAll = (...to: string[]) => `Here.${block('action', to.map((one) => ({ action: 'ask', to: one, question: 'Look at it.' })))}` // prettier-ignore
/** Every turn is used as long as the round lasts; comes back with how many it had. */
async function wholeRound() {
  const { round } = view()
  for (let n = 0; n < 20 && view().round === round && view().state === 'running'; n += 1) {
    const other = on().find((id) => id !== w.now()!.agent)
    await w.end({ changes: true, reply: other ? ask(other) : said('More to do.') })
  }
  return turnsDone(w.sqlite, { id: w.id, round })
}
/** Two more rounds go by, with as many turns as the agents that are left have, and none for those who aren't. */
async function goesOnFor(agents: string[]) {
  expect(on()).toEqual(agents)
  await wholeRound()
  const { length } = w.begun
  for (let n = 0; n < 2; n += 1) {
    const { round } = view()
    const had = await wholeRound()
    // Alone, a round is over with its first turn.
    expect(had).toBe(agents.length === 1 ? 1 : goalTurns(1, agents.length))
    expect(view()).toMatchObject({ state: 'running', round: round + 1, paused: null })
  }
  for (const { agent } of w.begun.slice(length)) expect(agents).toContain(agent)
  // What the card says of its turns is counted from this.
  expect(view().orders.added).toEqual(agents.slice(1))
}

test('who was named next leaves', async () => {
  w = await three()
  await w.end({ changes: true, reply: askAll('birch', 'dune') })
  expect(w.now()?.agent).toBe('birch')
  await w.leave('dune')
  expect(w.now()?.agent).toBe('birch')
  await goesOnFor(['atlas', 'birch'])
})

test('who was at work leaves', async () => {
  w = await three()
  await w.end({ changes: true, reply: ask('birch') })
  await w.leave('birch')
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  await goesOnFor(['atlas', 'dune'])
})

test('two leave, one of them at work, and the one who is left goes on alone', async () => {
  w = await three()
  await w.end({ changes: true, reply: askAll('birch', 'dune') })
  await w.leave('birch')
  await w.leave('dune')
  await goesOnFor(['atlas'])
})

test('who stands with @ in the text leaves: from then on a round has no turns for them', async () => {
  w = await three({ text: 'Tidy it with @birch and @dune.', added: [] })
  await w.leave('birch')
  await wholeRound()
  expect(await wholeRound()).toBe(goalTurns(1, 2))
  expect(view()).toMatchObject({ state: 'running', unknown: [] })
})

test('one leaves the room and one is removed from the team', async () => {
  w = await three()
  await w.leave('birch')
  await w.ingest.submit({
    ...{ source: 'test', identity: 'removed' },
    apply: ({ sqlite }) => endGoalsOf(sqlite, { agentId: 'dune', name: 'Dune' }, AT).events,
  })
  w.remove('dune')
  await w.settle()
  await goesOnFor(['atlas'])
})

test('it waits for the person, somebody leaves, and “Go on” does go on', async () => {
  w = await three()
  await w.end({ reply: said('', { ask: 'May I?' }) })
  await w.leave('birch')
  expect(view().paused?.reason).toBe('asks')
  await w.goOn()
  await goesOnFor(['atlas', 'dune'])
})

test('only when the one who has it leaves does it pause, and who left before isn’t asked for', async () => {
  w = await three()
  await w.leave('birch')
  await w.leave('atlas')
  expect(view()).toMatchObject({ state: 'paused', room: { left: { name: 'atlas' } } })
  expect(on()).toEqual(['dune'])
  await w.takeOver('dune')
  await goesOnFor(['dune'])
})

test('when nobody is left it pauses, and the card is the way out', async () => {
  w = await three()
  for (const agent of ['atlas', 'dune', 'birch']) await w.leave(agent)
  expect(view()).toMatchObject({ state: 'paused', agents: [], room: { left: { name: 'atlas' } } })
  await expect(w.goOn()).rejects.toThrow('atlas left the room. Choose who takes over')
  w.change({ starts: 'birch', added: ['birch'] })
  expect(view()).toMatchObject({ agents: [{ agentId: 'birch', starts: true }], room: { left: null } }) // prettier-ignore
  await w.goOn()
  expect(w.now()?.agent).toBe('birch')
  await wholeRound()
  await wholeRound()
  expect(view()).toMatchObject({ state: 'running', paused: null })
})
