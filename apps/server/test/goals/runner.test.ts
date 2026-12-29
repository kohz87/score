import { afterEach, expect, test } from 'vitest'
import { AT, see } from './helpers.ts'
import { ask, block, said, seen, world, type World } from './work-helpers.ts'

// Decision 241: what works on a goal, step by step.

const RL = 'The rows are blue.'
let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const rounds = (n: number) => ({ kind: 'rounds' as const, rounds: n })
const state = () => seen(w).view.state

test('three rounds with two agents, one after the other, end when all lines are met', async () => {
  w = await world({
    end: rounds(5),
    doneWhen: [see('a', RL), { id: 'c', kind: 'command', words: 'make test' }],
  })
  w.fails.add('make test')
  expect(w.now()).toMatchObject({ agent: 'atlas', state: 'active' })
  expect(w.now()?.input).toContain('Tidy the list.')

  // Round 1: Atlas changes something and asks Birch, who finds it not good.
  await w.end({ changes: true, reply: ask('birch') })
  expect(w.now()).toMatchObject({ agent: 'birch' })
  expect(seen(w).view.parts).toMatchObject([
    { agentId: 'atlas', state: 'waits', waitsFor: 'birch' },
    { agentId: 'birch', state: 'working' },
  ])
  await w.end({ reply: said('Not yet.', { seen: [{ line: 'a', met: false, note: 'Still red' }] }) })
  expect(w.now()?.agent).toBe('atlas')
  expect(w.now()?.input).toContain('> Not yet.'.slice(0, 1))
  await w.end({ reply: said('Made the rows.', { nothing_left: true }) })
  expect(w.notes()).toEqual([1])
  expect(seen(w).work.rounds).toMatchObject([{ round: 1, words: 'Made the rows.' }])

  // Round 2: better, and Birch says so, but the command still fails.
  expect(w.now()?.input).toMatch(/round 2.*Still red/s)
  await w.end({ changes: true, reply: ask('birch') })
  await w.end({ reply: said('Good.', { seen: [{ line: 'a', met: true }] }) })
  await w.end()
  expect(state()).toBe('running')

  // Round 3: nothing else is changed; the command passes.
  w.fails.clear()
  await w.end()
  const { view, work } = seen(w)
  expect(view).toMatchObject({ state: 'ended', round: 3, ended: { outcome: 'met' } })
  expect(view.lines.map((line) => line.state)).toEqual(['met', 'met'])
  expect(work.rounds.map(({ round }) => round)).toEqual([1, 2, 3])
  expect(w.notes()).toEqual([1, 2, 3, null])
  expect(w.commands.map(({ tree }) => tree)).toEqual(['tree-1', 'tree-2', 'tree-2'])
  expect(w.commits).toHaveLength(4)
  expect([...new Set(w.begun.map(({ agent }) => agent))]).toEqual(['atlas', 'birch'])
})

test('a command that the person took off the list is not run any more, also in the middle of a round', async () => {
  w = await world({ end: rounds(5), doneWhen: [{ id: 'c', kind: 'command', words: 'make test' }] })
  w.listed.delete('make test')
  await w.end({ changes: true })
  expect(w.commands).toEqual([])
  const { view } = seen(w)
  expect(view.lines).toMatchObject([
    { state: 'not_met', note: 'It isn’t on the list of this project any more.' },
  ])
  // The next round isn't begun: the person is asked.
  expect(view).toMatchObject({ state: 'paused', paused: { reason: 'problem' } })
  w.listed.add('make test')
  await w.goOn()
  await w.end({ changes: true })
  expect(w.commands).toHaveLength(1)
  expect(state()).toBe('ended')
})

test('without lines it ends when the agent who starts says that nothing is left, and not before', async () => {
  w = await world({ end: rounds(9) })
  await w.end({ changes: true })
  expect(state()).toBe('running')
  await w.end({ reply: said('All there.', { nothing_left: true }) })
  expect(seen(w).view.ended).toMatchObject({ outcome: 'met', note: 'All there.' })
})

test('an agent that changed something never ticks, and its word is not enough while another could look', async () => {
  const met = { seen: [{ line: 'a', met: true, note: 'I see it' }], nothing_left: true }
  w = await world({ end: rounds(9), doneWhen: [see('a', RL)] })
  await w.end({ changes: true, reply: said('Done.', met) })
  expect(seen(w).view).toMatchObject({ state: 'running', round: 2, lines: [{ state: 'says' }] })
  await w.close()
  // Alone, nobody else could.
  w = await world({ added: [], end: rounds(9), doneWhen: [see('a', RL)] })
  await w.end({ changes: true, reply: said('Done.', met) })
  expect(seen(w).view).toMatchObject({ ended: { outcome: 'met' }, lines: [{ state: 'says' }] })
})

test('the rounds end it as not met, and with “until then” it goes on although all is met', async () => {
  w = await world({ end: rounds(2), stopEarly: false })
  await w.end({ reply: said('Done.', { nothing_left: true }) })
  expect(seen(w).view).toMatchObject({ state: 'running', round: 2 })
  await w.end({ changes: true })
  expect(seen(w).view.ended).toMatchObject({
    outcome: 'not_met',
    note: 'The 2 rounds are used up.',
  })
})

test('a time cuts the turn that runs, and what is there is still committed and checked', async () => {
  const at = new Date(Date.parse(AT) + 60_000).toISOString()
  w = await world({
    end: { kind: 'time', at },
    doneWhen: [{ id: 'c', kind: 'command', words: 'make test' }],
  })
  w.fails.add('make test')
  w.clock.at += 61_000
  await w.say('Hurry') // Anything that lets it look.
  await w.end({ changes: true })
  const { view } = seen(w)
  expect(view.ended).toMatchObject({ outcome: 'not_met', note: 'The time you set is over.' })
  expect(w.commands).toHaveLength(1)
  expect(w.now()).toBeNull()
})

test('the same command failing three rounds in a row pauses it; “Go on” lets it try again', async () => {
  w = await world({ end: { kind: 'me' }, doneWhen: [{ id: 'c', kind: 'command', words: 'make test' }] }) // prettier-ignore
  w.fails.add('make test')
  for (let n = 0; n < 3; n += 1) await w.end({ changes: true })
  expect(seen(w).view.paused).toMatchObject({ reason: 'brake', note: '“make test” failed 3 rounds in a row.' }) // prettier-ignore
  expect(w.now()).toBeNull()
  await w.goOn()
  expect(seen(w).view).toMatchObject({ state: 'running', round: 4 })
  await w.end({ changes: true })
  expect(state()).toBe('running')
})

test('Stop ends the turn at once, starts nothing, and “Go on” goes on with the same part', async () => {
  w = await world({ end: rounds(3) })
  await w.end({ changes: true, reply: ask('birch') })
  await w.stop()
  expect([state(), w.now()]).toEqual(['paused', null])
  const { length } = w.begun
  await w.settle()
  expect(w.begun).toHaveLength(length)
  await w.goOn()
  expect(w.now()).toMatchObject({ agent: 'birch' })
  expect(seen(w).view.round).toBe(1)
  await w.end()
  expect(w.now()?.agent).toBe('atlas')
})

test('a restart pauses it and says so; “Go on” goes on in the same round', async () => {
  w = await world({ end: rounds(3) })
  await w.restart()
  expect(seen(w).view.paused).toMatchObject({ reason: 'restart' })
  expect(w.now()).toBeNull()
  await w.goOn()
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  expect(w.now()?.input).toContain('You were stopped in the middle')
  expect(seen(w).view.round).toBe(1)
})

test('Score is stopped in the middle of a step: the goal says that, and one “Go on” goes on', async () => {
  w = await world({ end: rounds(3) })
  await w.shutDown()
  expect(seen(w).view.paused).toMatchObject({ reason: 'restart', note: null })
  await w.goOn()
  expect([state(), w.now()?.agent]).toEqual(['running', 'atlas'])
  expect(w.now()?.input).toContain('You were stopped in the middle')
})

test('a goal that stood paused over a step that was cut off with Score goes on with one “Go on” too', async () => {
  w = await world({ end: rounds(3) })
  w.ready.refuses = true
  await w.end({ status: 'interrupted', reply: '' })
  expect(state()).toBe('paused')
  w.ready.refuses = false
  await w.restart()
  await w.goOn()
  expect([state(), w.now()?.agent]).toEqual(['running', 'atlas'])
})

test('an answer that was whole before Score was stopped is read, not asked for again', async () => {
  w = await world({ end: rounds(3) })
  w.ready.refuses = true
  await w.end({ reply: ask('birch') })
  expect(state()).toBe('paused')
  w.ready.refuses = false
  await w.restart()
  await w.goOn()
  expect([state(), w.now()?.agent]).toEqual(['running', 'birch'])
})

test('a turn that was cut after 30 minutes goes on by itself; one that failed asks', async () => {
  w = await world()
  await w.end({ status: 'failed', error: 'Stopped after 30 minutes', reply: '' })
  expect(state()).toBe('running')
  expect(w.now()?.input).toContain('Your turn was cut after its time')
  await w.end({ status: 'interrupted', reply: '' })
  expect(seen(w).view.paused).toMatchObject({ reason: 'restart' })
  await w.goOn()
  await w.end({ status: 'failed', error: 'Signed out', reply: '' })
  expect(seen(w).view.paused).toMatchObject({
    reason: 'step',
    note: 'atlas didn’t finish: Signed out',
  })
  await w.goOn()
  expect(w.now()?.agent).toBe('atlas')
})

test('a part for somebody who isn’t on the list goes to nobody, and the giver hears why', async () => {
  w = await world()
  await w.end({ reply: ask('cedar') })
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  expect(w.now()?.input).toContain('that agent isn’t on the goal’s list')
})

test('several at once are worked on one after the other, and all come back together', async () => {
  w = await world({ added: ['birch', 'cedar'] })
  const two = ['birch', 'cedar'].map((to) => ({ action: 'ask', to, question: `For ${to}` }))
  await w.end({ reply: `Both.${block('action', two)}` })
  expect(w.now()).toMatchObject({ agent: 'birch' })
  await w.end({ reply: said('One') + ' first answer' })
  expect(w.now()).toMatchObject({ agent: 'cedar' })
  await w.end({ reply: 'Second answer' })
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  expect(w.now()?.input).toMatch(/first answer.*Second answer/s)
})

test('what the person writes is read by the next step, and no round ends over it', async () => {
  w = await world({ end: rounds(5) })
  await w.say('Green instead')
  expect(seen(w).work.unread).toBe(1)
  await w.end({ reply: said('All there.', { nothing_left: true }) })
  expect(state()).toBe('running')
  expect(w.now()?.input).toContain('> Green instead')
  expect(seen(w).work.unread).toBe(0)
  await w.end({ reply: said('Green now.', { nothing_left: true }) })
  expect(seen(w).view.ended).toMatchObject({ outcome: 'met' })
})

test('a change of the card holds from the next round, also for who may work', async () => {
  w = await world({ end: rounds(4) })
  w.change({ added: ['cedar'], text: 'Tidy it twice.' })
  await w.end({ reply: ask('birch') })
  expect(w.now()?.agent).toBe('birch')
  await w.end()
  await w.end({ reply: said('x', { nothing_left: true }) })
  // It was met by the old words, not by the new ones.
  expect(w.now()?.input).toContain('Tidy it twice.')
  await w.end({ reply: ask('birch') })
  expect(w.now()?.agent).toBe('atlas')
  await w.end({ reply: ask('cedar') })
  expect(w.now()?.agent).toBe('cedar')
})

test('a change saved before the time was over still gets one round, which the time doesn’t cut; then it ends', async () => {
  const at = new Date(Date.parse(AT) + 60_000).toISOString()
  for (const met of [true, false]) {
    w = await world({ end: { kind: 'time', at }, doneWhen: [{ id: 'c', kind: 'command', words: 'make test' }] }) // prettier-ignore
    w.change({ text: 'Tidy it twice.' })
    w.clock.at += 61_000
    await w.end({ changes: true })
    // The first round was cut, and all its lines are met: by the old words.
    expect(seen(w).view).toMatchObject({ state: 'running', round: 2 })
    expect(w.now()?.input).toContain('Tidy it twice.')
    expect(w.now()?.input).toContain('the last one: the time is over')
    expect(() => w.change({ text: 'And a third time.' })).toThrow('still to come')
    // Stopped and gone on with, it is the same round still.
    await w.stop()
    await w.goOn()
    expect(seen(w).view).toMatchObject({ state: 'running', round: 2 })
    if (!met) w.fails.add('make test')
    await w.end({ changes: true })
    expect(seen(w).view).toMatchObject({
      ...{ state: 'ended', round: 2 },
      ended: met
        ? { outcome: 'met' }
        : {
            outcome: 'not_met',
            note: 'The time you set is over. Your change still had one round.',
          },
    })
    expect(w.now()).toBeNull()
    if (met) await w.close()
  }
})

test('a change saved in a pause gets its round too when the time passes before “Go on”', async () => {
  const at = new Date(Date.parse(AT) + 60_000).toISOString()
  w = await world({ end: { kind: 'time', at } })
  await w.end({ changes: true })
  await w.stop()
  w.change({ text: 'Tidy it twice.' })
  w.clock.at += 61_000
  await w.goOn()
  expect(w.now()?.input).toContain('Tidy it twice.')
  await w.end({ changes: true })
  expect(seen(w).view.ended).toMatchObject({ outcome: 'not_met' })
})

test('a change of who works alone doesn’t make a met goal unmet when the time is over', async () => {
  const at = new Date(Date.parse(AT) + 60_000).toISOString()
  w = await world({ end: { kind: 'time', at }, stopEarly: false, doneWhen: [{ id: 'c', kind: 'command', words: 'make test' }] }) // prettier-ignore
  w.change({ added: ['birch', 'cedar'] })
  w.clock.at += 61_000
  await w.end({ changes: true })
  expect(seen(w).view).toMatchObject({ round: 1, ended: { outcome: 'met' } })
})
