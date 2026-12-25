import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import {
  featureNames,
  limitsOf,
  searchArgs,
  searchPrompt,
} from '../../src/runtimes/coding/search/launch.ts'
import { SearchPlaces } from '../../src/runtimes/coding/search/places.ts'
import { SearchReader } from '../../src/runtimes/coding/search/reader.ts'
import { FIXTURES } from './coding-fixtures.ts'

// The rules of a search through Codex (RT.R3-30) for any words and any events.

const LINES = readFileSync(`${FIXTURES}codex-search.jsonl`, 'utf8').split('\n').filter(Boolean)
const read = (lines: readonly string[]) => {
  const reader = new SearchReader()
  for (const line of lines) if (!reader.push(line)) break
  return reader
}
const page = (n: number) => ({
  type: 'text_result',
  url: `https://example.com/${n}`,
  title: `${n}`,
})
const search = (type: string, results?: unknown[]) => ({
  type,
  item: { id: 'i', type: 'web_search', query: 'q', action: { type: 'other' }, results },
})
const message = (text: string) => ({
  type: 'item.completed',
  item: { id: 'i', type: 'agent_message', text },
})
const fine = fc.oneof(
  fc.constant({ type: 'turn.started' }),
  fc.constant({ type: 'item.completed', item: { id: 'i', type: 'reasoning', text: 'hm' } }),
  fc.constant(search('item.started')),
  fc.array(fc.nat(50), { maxLength: 4 }).map((all) => search('item.completed', all.map(page))),
  fc.string().map(message),
)
const foreign = fc.oneof(
  fc
    .constantFrom(
      'command_execution',
      'file_change',
      'mcp_tool_call',
      'todo_list',
      'error',
      'collab',
    )
    .chain((type) =>
      fc
        .constantFrom('item.started', 'item.updated', 'item.completed')
        .map((event) => ({ type: event, item: { id: 'i', type } })),
    ),
  fc.string().map((type) => ({ type: `x${type}` })),
  fc.constant({ type: 'item.completed' }),
  fc.jsonValue().map((value) => ({ value })),
)
const DONE = { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }
const text = (events: readonly unknown[]) => events.map((event) => JSON.stringify(event))

test('the words are in no argument, and Codex is told them as one line after Score’s own text and nothing more', () => {
  const empty = searchPrompt('')
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (words) => {
      const prompt = searchPrompt(words)
      const start = empty.trimEnd()
      expect(prompt.startsWith(start)).toBe(true)
      const told = prompt.slice(start.length)
      expect(told.endsWith('\n')).toBe(true)
      expect(told.trimEnd()).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}]/u)
      const bare = (some: string) => some.toWellFormed().replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, '')
      expect(bare(told)).toBe(bare(words))
    }),
  )
  // Its arguments can't hold them: they are made from the folder and the names alone.
  expect(searchArgs.length).toBe(2)
})

test('only names that a version lists are switched off, and none is started without the shell off', async () => {
  const help = `${readFileSync(`${FIXTURES}help/codex.txt`, 'utf8').trimEnd()}\n      --ephemeral\n      --disable <F>\n`
  const names = fc.constantFrom(
    'shell_tool',
    'apps',
    'plugins',
    'hooks',
    'goals',
    'brand_new',
    'other',
  )
  await fc.assert(
    fc.asyncProperty(fc.uniqueArray(names), async (known) => {
      const list = known.map((name) => `${name}   stable   true`).join('\n')
      const limits = await limitsOf('0.180.2', (args) =>
        Promise.resolve(args[0] === 'features' ? list : help),
      )
      expect(featureNames(list)).toEqual(new Set(known))
      expect(limits.ok).toBe(known.includes('shell_tool'))
      if (limits.ok) expect(limits.off.every((name) => known.includes(name as never))).toBe(true)
    }),
  )
})

test('any order of searches, messages and reasoning is read: every page, and the last message', () => {
  fc.assert(
    fc.property(fc.array(fine, { maxLength: 12 }), fc.string(), (events, last) => {
      const reader = read(text([...events, message(last), DONE]))
      expect(reader.problem).toBeNull()
      expect(reader.summary).toBe(last)
      const all = events.flatMap((event) =>
        'item' in event && 'results' in event.item && event.type === 'item.completed'
          ? (event.item.results ?? [])
          : [],
      )
      expect(reader.pages).toHaveLength(all.length)
    }),
  )
})

test('anything else, at any place, ends it at once and there is no answer', () => {
  fc.assert(
    fc.property(fc.array(fine, { maxLength: 8 }), foreign, fc.nat(8), (events, other, at) => {
      const reader = new SearchReader()
      const before = events.slice(0, at)
      for (const line of text(before)) expect(reader.push(line)).toBe(true)
      expect(reader.push(JSON.stringify(other))).toBe(false)
      for (const line of text([message('later'), DONE])) expect(reader.push(line)).toBe(false)
      expect(reader.problem).not.toBeNull()
      expect(reader.summary).toBeNull()
    }),
  )
  const after = read([...LINES, JSON.stringify(message('after the end'))])
  expect(after.summary).toBeNull()
})

test('cut at any place there is no answer, and never a throw', () => {
  const whole = LINES.join('\n')
  expect(read(LINES).summary).toMatch(/^The current release/)
  fc.assert(
    fc.property(fc.nat(whole.length - 1), (at) => {
      expect(read(whole.slice(0, at).split('\n').filter(Boolean)).summary).toBeNull()
    }),
    { numRuns: 500 },
  )
  fc.assert(fc.property(fc.array(fc.string()), (lines) => void read(lines)))
})

test('never more than the places at once, in the order they came, and no place is lost', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ stops: fc.boolean(), turns: fc.nat(4) }), { maxLength: 12 }),
      async (all) => {
        const places = new SearchPlaces(2)
        let running = 0
        const order: number[] = []
        await Promise.all(
          all.map(async ({ stops, turns }, index) => {
            const stop = new AbortController()
            const place = places.take(stop.signal)
            if (stops) stop.abort(new Error('enough'))
            try {
              await place
            } catch {
              return
            }
            order.push(index)
            running += 1
            expect(running).toBeLessThanOrEqual(2)
            for (let turn = 0; turn < turns; turn += 1) await Promise.resolve()
            running -= 1
            places.free()
          }),
        )
        expect(order).toEqual([...order].sort((a, b) => a - b))
        const free = new AbortController().signal
        await Promise.all([places.take(free), places.take(free)])
      },
    ),
  )
})

test('a group that nobody could end keeps its place while it lives', async () => {
  let lives = true
  const places = new SearchPlaces(1, () => (lives ? 'exists' : 'none'))
  const signal = new AbortController().signal
  await places.take(signal)
  places.free(4242)
  let got = false
  const next = places.take(signal).then(() => (got = true))
  await Promise.resolve()
  expect(got).toBe(false)
  lives = false
  const later = places.take(signal)
  await next
  places.free()
  await later
})
