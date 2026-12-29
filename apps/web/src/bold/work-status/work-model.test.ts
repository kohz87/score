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
import { cardOf, isSeveral, noteOf, partsOf, roomWords, SLOTS, smallOf, stateWords, type Section } from './work-model.ts' // prettier-ignore
import { agentOf, itemOf, min, steps, workOf } from './work-samples.ts'

const said = (sections: Section[]) =>
  sections.map(({ name, rows, of }) => [
    of === null ? name : `${name} ${rows.length}/${of}`,
    ...rows.map((row) => (row.kind === 'run' ? row.item.name : row.text)),
  ])
const cardFor = (agents: WorkAgent[], items = [] as ReturnType<typeof itemOf>[], pauses = workOf([]).pauses) => {
  const work = { agents, pauses }
  return cardOf(partsOf(work, items, 'room-1'), isSeveral(work, items))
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
  })
  .map(({ id, ...over }) => itemOf(id, over))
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
        const card = cardOf(parts, isSeveral({ agents, pauses }, items))
        const lines = card.reduce((sum, { rows }) => sum + rows.length + 1, 0)
        expect(lines).toBeLessThanOrEqual(SLOTS)
        for (const { name, rows, of } of card) {
          expect(rows.length).toBeGreaterThan(0)
          if (of !== null) expect(of).toBe(parts[name].length)
        }
        // Who waits for the person is always among them.
        if (parts.asks.length > 0) expect(card[0]?.name).toBe('asks')
        const keys = Object.values(parts).flatMap((rows) => rows.map(({ key }) => key))
        expect(new Set(keys).size).toBe(keys.length)
        const small = smallOf(parts, 0)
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
  expect(said([now!])[0]).toEqual(['now 4/10', 'a', 'pnpm 0', 'pnpm 1', 'pnpm 8'])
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
