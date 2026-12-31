import type { HomeWorkLine, WorkAgent, WorkStep } from '@score/contract'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  HOME_SLOTS,
  homeMark,
  homeRows,
  homeWords,
  lineWords,
  pressingWords,
} from './home-model.ts'
import { cardOf, hasStep, noteOf, partsOf, roomWords, SLOTS, SMALL_ROWS, smallOf, stateWords, stepWords, type Section } from './work-model.ts' // prettier-ignore
import { agentOf, itemOf, min, steps, workOf } from './work-samples.ts'

const said = (sections: Section[]) =>
  sections.map(({ name, rows, of }) => [
    of === null ? name : `${name} ${rows.length}/${of}`,
    ...rows.map((row) => (row.kind === 'run' ? row.item.name : row.text)),
  ])
const cardFor = (agents: WorkAgent[], items = [] as ReturnType<typeof itemOf>[], pauses = workOf([]).pauses) => {
  return cardOf(partsOf({ agents, pauses }, items, 'room-1'))
} // prettier-ignore

test('the card: now with what runs beside it, the next three, the last two', () => {
  const list = steps('x a', 'x b', 'x c', '> d', 'e', 'f', 'g', 'h')
  expect(said(cardFor([agentOf('builder', list)], [itemOf('1')]))).toEqual([
    ['now', 'd', 'pnpm 1'],
    ['next', 'e', 'f', 'g'],
    ['done', 'c', 'b'],
  ])
})

const step = (states: WorkStep['state'][]) =>
  fc.record({
    ...{ id: fc.uuid(), text: fc.string({ maxLength: 200 }), state: fc.constantFrom(...states) },
    startedAt: fc.option(fc.nat(500).map(min)),
    doneAt: fc.option(fc.nat(500).map(min)),
  })
const anyAgent = fc
  .record({
    agentId: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'),
    list: fc.array(step(['to_do', 'doing', 'done', 'left']), { maxLength: 40 }),
    state: fc.constantFrom<WorkAgent['state']>('works', 'asks', 'waits', 'done', 'failed', 'stopped', 'restarted'), // prettier-ignore
    listIsOver: fc.boolean(),
  })
  .map(({ agentId, list, ...over }) => agentOf(agentId, list, over))
const anyRun = fc
  .record({
    agentId: fc.constantFrom('a', 'b', 'x'),
    id: fc.uuid(),
    kind: fc.constantFrom('command' as const, 'agent' as const),
    state: fc.constantFrom('running' as const, 'failed' as const),
    step: fc.constantFrom(undefined, null, 'Reading a.md'),
    asks: fc.boolean(),
  })
  // What the server tells of: only an own agent that runs has a step.
  .map(({ id, step, asks, ...over }) =>
    itemOf(id, {
      ...over,
      ...(over.kind === 'agent' && over.state === 'running' && step !== undefined
        ? { step, ...(asks ? { asks } : {}) }
        : {}),
    }),
  )
const second = ({ rows, two }: Section) =>
  two ? rows.filter((row) => row.kind === 'run' && hasStep(row.item)).length : 0
const asksIn = (rows: Section['rows']) =>
  rows.filter((row) => row.kind === 'run' && row.item.asks === true).length
const linesOf = (sections: Section[]) =>
  sections.reduce((sum, section) => sum + section.rows.length + 1 + second(section), 0)
const anyPause = fc.record({
  ...{ kind: fc.constantFrom('exchange' as const, 'goal' as const), id: fc.uuid() },
  ...{ agentId: fc.constantFrom('a', 'b'), reason: fc.constant('brake' as const), at: fc.constant(min(1)) }, // prettier-ignore
})

test('whatever the list: never more lines than the card has room for, and each heading has one below it', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(anyAgent, { selector: ({ agentId }) => agentId }),
      fc.array(anyRun, { maxLength: 15 }),
      fc.array(anyPause as fc.Arbitrary<ReturnType<typeof workOf>['pauses'][number]>, { maxLength: 6 }), // prettier-ignore
      (agents, items, pauses) => {
        const parts = partsOf({ agents, pauses }, items, 'room-1')
        const card = cardOf(parts)
        expect(linesOf(card)).toBeLessThanOrEqual(SLOTS)
        const steps = items.filter(hasStep).length
        const small = smallOf(parts, 0)
        expect(linesOf(small.sections)).toBeLessThanOrEqual(SLOTS)
        for (const sections of [card, small.sections]) {
          // Two have a second line, or one, or none; of three or more none has.
          const all = sections.reduce((sum, one) => sum + second(one), 0)
          expect(all).toBeLessThanOrEqual(steps > 2 ? 0 : 2)
          const now = sections.find(({ name }) => name === 'now')
          // There is always room for it.
          expect(now !== undefined).toBe(parts.now.length > 0)
          if (!now) continue
          expect(now.rows.length).toBeLessThanOrEqual(SMALL_ROWS)
          // Who asks is left out only for others who ask.
          const asking = asksIn(parts.now)
          expect(asksIn(now.rows)).toBe(Math.min(asking, now.rows.length))
          // None is left out while there is room for it.
          const shown = second({ ...now, two: true })
          const before = linesOf(sections.slice(0, sections.indexOf(now)))
          expect(now.two).toBe(shown > 0 && steps <= 2 && before + now.rows.length + 1 + shown <= SLOTS) // prettier-ignore
        }
        for (const { name, rows, of } of card) {
          expect(rows.length).toBeGreaterThan(0)
          if (of !== null) expect(of).toBe(parts[name].length)
        }
        // Who waits for the person is always among them.
        if (parts.asks.length > 0) expect(card[0]?.name).toBe('asks')
        const keys = Object.values(parts).flatMap((rows) => rows.map(({ key }) => key))
        expect(new Set(keys).size).toBe(keys.length)
        const shown = small.sections.reduce((sum, { rows }) => sum + rows.length, 0)
        expect(shown + small.more).toBe(parts.asks.length + parts.now.length)
      },
    ),
  )
})

test('the height of the card is a number of lines, not what is in it', () => {
  const css = readFileSync(join(import.meta.dirname, 'work-status.css'), 'utf8').replace(
    /\s+/g,
    ' ',
  )
  expect(css).toContain(`.wst-body { height: calc(${SLOTS} * var(--wst-row)); overflow: hidden; }`)
  expect(css).toMatch(/\.wst-row \{[^}]* height: var\(--wst-row, 32px\)/)
  expect(css).toMatch(/\.wst-title \{[^}]* height: var\(--wst-row, 32px\)/)
  const home = readFileSync(join(import.meta.dirname, 'home-status.css'), 'utf8').replace(/\s+/g, ' ') // prettier-ignore
  expect(home).toContain(`.wst-lines { height: calc(${HOME_SLOTS} * 36px);`)
})

test('a failure is never left out for something that still runs', () => {
  const items = Array.from({ length: 9 }, (_, n) =>
    itemOf(String(n), n === 8 ? { state: 'failed' } : {}),
  )
  const [now] = cardFor([agentOf('builder', steps('> a', 'b'))], items)
  expect(said([now!])[0]).toEqual(['now 5/10', 'a', 'pnpm 0', 'pnpm 1', 'pnpm 2', 'pnpm 8']) // prettier-ignore
})

test('of six sub-agents the sixth asks: it is on the card, with a list and without', () => {
  const items = [1, 2, 3, 4, 5, 6].map((n) =>
    itemOf(String(n), {
      ...{ kind: 'agent', name: `do ${n}`, step: null },
      ...(n === 5 ? { state: 'failed' } : n === 6 ? { asks: true } : {}),
    }),
  )
  const parts = (list: string[]) =>
    partsOf({ agents: [agentOf('builder', steps(...list))], pauses: [] }, items, 'room-1')
  expect(said(cardOf(parts(['> a', 'b'])))[0]).toEqual(['now 5/7', 'a', 'do 1', 'do 2', 'do 5', 'do 6']) // prettier-ignore
  const small = smallOf({ ...parts([]), now: parts([]).now.filter(({ kind }) => kind === 'run') }, 0) // prettier-ignore
  expect(said(small.sections)[0]).toEqual(['now', 'do 1', 'do 2', 'do 3', 'do 5', 'do 6'])
  expect(small.more).toBe(1)
})

const sub = (id: string, over: Parameters<typeof itemOf>[1] = {}) =>
  itemOf(id, { kind: 'agent', name: `do ${id}`, step: null, ...over })

test('one or two sub-agents take two lines each, more take one; next and done give way', () => {
  const list = steps('x a', 'x b', 'x c', '> d', 'e', 'f', 'g', 'h')
  const shape = (...items: ReturnType<typeof itemOf>[]) => {
    const card = cardFor([agentOf('builder', list)], items)
    expect(linesOf(card)).toBe(SLOTS)
    return card.map((one) => [one.name, one.rows.length, second(one)])
  }
  expect(shape(sub('1'))).toEqual([['now', 2, 1], ['next', 2, 0], ['done', 2, 0]]) // prettier-ignore
  expect(shape(sub('1'), sub('2'))).toEqual([['now', 3, 2], ['next', 1, 0], ['done', 1, 0]]) // prettier-ignore
  expect(shape(sub('1'), sub('2'), itemOf('3'))).toEqual([
    ['now', 4, 2],
    ['next', 2, 0],
  ])
  expect(shape(sub('1'), sub('2'), sub('3'), sub('4'))).toEqual([['now', 5, 0], ['next', 1, 0], ['done', 1, 0]]) // prettier-ignore
  // Nobody tells what these do now.
  expect(shape(itemOf('1', { kind: 'agent' }), sub('2', { state: 'failed' }))).toEqual([['now', 3, 0], ['next', 2, 0], ['done', 2, 0]]) // prettier-ignore
})

test('what a sub-agent does, in the words of the other lines', () => {
  const said = (step: string | null) => stepWords({ step })
  expect(said(null)).toBe('Starts…')
  expect(said('Reading src/menu/Menu.tsx')).toBe('Reads src/menu/Menu.tsx')
  expect(said('Editing src/a.ts')).toBe('Changes src/a.ts')
  expect(said('Searching for closeMenu')).toBe('Looks for closeMenu')
  expect(said('Running npm test -- contact')).toBe('Runs npm test -- contact')
  // The model's own name for a command.
  expect(said('Running Show the latest commit')).toBe('Show the latest commit')
  // Anything else stays as it was told.
  expect(said('Reading')).toBe('Reading')
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), (words) => {
      if (!/^[A-Z]/.test(words)) expect(said(words)).toBe(words)
    }),
  )
})

test('one that asks, one that works without a list, and one that waits for another', () => {
  const ask = {
    kind: 'approval',
    id: 'one',
    runId: 'run',
    text: 'npm install',
    at: min(3),
  } as const
  const agents = [
    agentOf('a', steps('x look', '> build', 'test'), { state: 'asks', ask }),
    agentOf('b', []),
    agentOf('c', steps('> read'), { state: 'waits', waitsFor: 'a' }),
  ]
  expect(said(cardFor(agents))).toEqual([
    ['asks', 'build'],
    ['now', 'Works, keeps no list', 'read'],
    ['next', 'test'],
    ['done', 'look'],
  ])
  const work = workOf(agents)
  const name = (id: string) => id.toUpperCase()
  expect([...stateWords(work, name)]).toEqual([['a', 'waits for your yes'], ['b', 'works'], ['c', 'waits for A']]) // prettier-ignore
  expect(roomWords(work, name)).toEqual({ asks: true, words: 'A waits for you' })
  expect(roomWords(workOf(agents.slice(1)), name)).toEqual({ asks: false, words: '1 at work' })
  expect(roomWords(workOf([]), name)).toBeNull()
})

test('whoever works without a current step says what it does now, in each of the three cases', () => {
  const now = 'Write: /work/src/import.ts'
  const first = (list: WorkStep[], over: Partial<WorkAgent>) =>
    said(cardFor([agentOf('b', list, over)])).find(([name]) => name === 'now')
  for (const [list, listIsOver, old] of [
    [steps('x a'), true, 'Works, no new list yet'],
    [steps('x a', 'b'), false, 'Between two steps'],
    [[], false, 'Works, keeps no list'],
  ] as const) {
    expect(first([...list], { listIsOver, now })).toEqual(['now', 'Writes import.ts'])
    expect(first([...list], { listIsOver })).toEqual(['now', old])
  }
  // A current step of its list says more.
  expect(first(steps('> b'), { now })).toEqual(['now', 'b'])
  expect(lineWords(line(1, [], { step: null, now }))).toBe('Writes import.ts')
  expect(lineWords(line(1, [], { now }))).toBe('Write')
})

test('the line under the list says how it ended, and nothing while it goes on', () => {
  const list = steps('x a', 'b')
  const note = (over: Partial<WorkAgent>, own = list) => noteOf(workOf([agentOf('b', own, over)]), (id) => id) // prettier-ignore
  const endedAt = min(5)
  expect(note({})).toBe('')
  expect(note({ state: 'stopped', endedAt })).toMatch(/^You stopped it at /)
  expect(note({ state: 'failed', endedAt })).toMatch(/^Ended with an error at /)
  expect(note({ state: 'restarted', endedAt })).toMatch(/^Score was restarted at /)
  expect(note({ state: 'done', endedAt })).toMatch(/^Ended at /)
  expect(note({ state: 'done', endedAt }, steps('x a'))).toMatch(/^Finished at /)
  expect(note({ changedAt: min(3) })).toMatch(/^List changed at /)
  expect(said(cardFor([agentOf('b', list, { state: 'stopped', endedAt })]))).toEqual([['open', 'b'], ['done', 'a']]) // prettier-ignore
})

const line = (n: number, next: string[], over: Partial<HomeWorkLine> = {}): HomeWorkLine => ({
  ...{ roomId: 'r', jobId: String(n), name: `Chat ${n}`, title: null, kind: 'works' },
  ...{
    restarted: false,
    agentId: null,
    ask: null,
    askKind: null,
    reason: null,
    step: 'Write',
    at: min(0),
    next,
  },
  ...{ done: 0, total: 3 },
  ...over,
})

test('Home: never more than its lines, the first chats first, and free room for what is next', () => {
  fc.assert(
    fc.property(
      fc.array(fc.array(fc.string(), { maxLength: 4 }), { maxLength: 12 }),
      fc.nat(3),
      (chats, linesLeft) => {
        const lines = chats.map((next, n) => line(n, next))
        const { rows, more } = homeRows({ lines, linesLeft })
        const used = rows.reduce((sum, { next }) => sum + 1 + next.length, more > 0 ? 1 : 0)
        expect(used).toBeLessThanOrEqual(HOME_SLOTS)
        expect(rows.length + more).toBe(chats.length + linesLeft)
        expect(rows.map((row) => row.line)).toEqual(lines.slice(0, rows.length))
        // Room is only left when nothing is left to say.
        if (more === 0 && used < HOME_SLOTS)
          expect(rows.every((row) => row.next.length === row.line.next.length)).toBe(true)
      },
    ),
  )
})

test('Home in words', () => {
  expect(homeWords({ asks: 1, failed: 1, works: 2 })).toBe('2 at work · 1 waits for you · 1 failed')
  expect(homeWords({ asks: 2, failed: 0, works: 0 })).toBe('2 wait for you')
  expect(pressingWords({ asks: 1, failed: 1, works: 2 })).toEqual({
    count: 1,
    words: 'waits for you',
  })
  expect(pressingWords({ asks: 0, failed: 1, works: 2 })).toEqual({ count: 1, words: 'failed' })
  expect(pressingWords({ asks: 0, failed: 0, works: 2 })).toEqual({ count: 2, words: 'at work' })
  expect([homeMark({ asks: 1, failed: 1, works: 1 }), homeMark({ asks: 0, failed: 1, works: 1 }), homeMark({ asks: 0, failed: 0, works: 1 })]).toEqual(['asks', 'failed', 'now']) // prettier-ignore
  expect(lineWords(line(1, []))).toBe('Write')
  // Without words of its own: a question isn't a yes.
  const asks = (askKind: HomeWorkLine['askKind'], ask = '') => lineWords(line(1, [], { kind: 'asks', ask, askKind })) // prettier-ignore
  expect([asks('question'), asks('approval'), asks(null), asks('question', 'Which size?')]).toEqual(['Has a question', 'Waits for your yes', 'Waits for your yes', 'Which size?']) // prettier-ignore
  expect(lineWords(line(1, [], { step: null, total: 0 }))).toBe('Works, keeps no list')
  expect(lineWords(line(1, [], { kind: 'failed' }))).toBe('Ended with an error at “Write”')
  expect(lineWords(line(1, [], { kind: 'failed', restarted: true }))).toBe('Score was restarted at “Write”') // prettier-ignore
  expect(lineWords(line(1, [], { kind: 'asks', ask: 'May I?' }))).toBe('May I?')
})
