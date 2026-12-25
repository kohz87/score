import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import {
  featureNames,
  limitsOf,
  searchArgs,
  searchPrompt,
} from '../../src/runtimes/coding/search/launch.ts'
import { LogWatch } from '../../src/runtimes/coding/search/log-watch.ts'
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

const HELP_WITH = (flags: readonly string[]) =>
  `${readFileSync(`${FIXTURES}help/codex.txt`, 'utf8').trimEnd()}\n${flags.map((flag) => `      ${flag}\n`).join('')}`
const FLAGS = ['--ephemeral', '--disable <F>', '--strict-config']

test('a newer version is used only with every name and option Score limits it with, whatever else it has', async () => {
  const tried = await limitsOf('0.170.0', () => Promise.reject(new Error('never asked')))
  const names: string[] = tried.ok ? [...tried.off] : []
  expect(names).toContain('shell_tool')
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(fc.constant<string[]>([]), fc.subarray(names)),
      fc.oneof(fc.constant(FLAGS), fc.subarray(FLAGS)),
      fc.uniqueArray(fc.constantFrom('brand_new', 'shell_tool_2', 'other')),
      fc.constantFrom('stable', 'removed'),
      async (missing, flags, more, stage) => {
        const known = [...more, ...names.filter((name) => !missing.includes(name))]
        const list = known
          .map((name) => `${name}   ${name === 'shell_tool' ? 'stable' : stage}   true`)
          .join('\n')
        const limits = await limitsOf('0.180.2', (args) =>
          Promise.resolve(args[0] === 'features' ? list : HELP_WITH(flags)),
        )
        expect(featureNames(list)).toEqual(new Set(known))
        expect(limits).toEqual(
          missing.length === 0 && flags.length === FLAGS.length
            ? { ok: true, off: names }
            : { ok: false, why: 'cant_limit' },
        )
      },
    ),
  )
  const removed = names.map((name) => `${name}  removed  true`).join('\n')
  const limits = await limitsOf('0.180.2', (args) =>
    Promise.resolve(args[0] === 'features' ? removed : HELP_WITH(FLAGS)),
  )
  expect(limits.ok).toBe(false)
})

const ROUTER = '2026-12-25T01:47:14.786519Z ERROR codex_core::tools::router: error='
test('a line of the log about a tool that isn’t the web is seen however it is cut, and nothing else is', () => {
  const other = fc.constantFrom(
    'apply_patch verification failed: Failed to read file to update /a/web_search: No such file',
    'exec_command failed for `ls`',
    'unsupported call: view_image',
    'something new',
  )
  const harmless = fc.oneof(
    fc
      .constantFrom('web_search failed: 503', 'unsupported call: web.run', 'web.run: timed out')
      .map((said) => ROUTER + said),
    fc.constantFrom('WARN codex_core::client: apply_patch', 'Reading prompt from stdin...', ''),
    fc.string({ maxLength: 30 }).map((said) => said.replaceAll('\n', ' ')),
    fc.constant('x'.repeat(10_000)),
  )
  fc.assert(
    fc.property(
      fc.array(harmless, { maxLength: 6 }),
      fc.option(other),
      fc.nat(6),
      fc.boolean(),
      fc.array(fc.integer({ min: 1, max: 60 }), { minLength: 1, maxLength: 5 }),
      (lines, bad, at, ended, sizes) => {
        const all = [...lines]
        if (bad !== null) all.splice(at, 0, ROUTER + bad)
        const log = all.join('\n') + (ended ? '\n' : '')
        let told = 0
        const watch = new LogWatch(() => (told += 1))
        for (let from = 0, n = 0; from < log.length; n += 1) {
          const size = sizes[n % sizes.length]!
          watch.push(log.slice(from, from + size))
          from += size
        }
        watch.end()
        expect(told).toBe(bad === null ? 0 : 1)
      },
    ),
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
