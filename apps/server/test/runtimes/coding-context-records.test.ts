import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { claudeDriver } from '../../src/runtimes/coding/claude-driver.ts'
import { createClaudeParser } from '../../src/runtimes/coding/claude-parser.ts'
import { sizeSaid, summaryWords } from '../../src/runtimes/coding/context-records.ts'
import { createLongClaudeParser } from '../../src/runtimes/coding/long-work/long-parser.ts'
import type { CodingEvent, LineParser } from '../../src/runtimes/coding/types.ts'

// What Claude Code 2.1.358 printed when its chat was shortened (docs/runbooks/context-size-real-check.md), read by the parsers.

const lines = (name: string) =>
  readFileSync(new URL(`../fixtures/coding/context/${name}.jsonl`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('{"_'))
const OURS = ['size', 'window', 'shortened', 'summary', 'not_shortened']
const read = (parser: LineParser, from: readonly string[]) =>
  from.flatMap((line) => parser.parse(line)).filter((event) => OURS.includes(event.kind))
const brief = (events: CodingEvent[]) =>
  events.map((event) =>
    event.kind === 'size'
      ? event.used
      : event.kind === 'shortened'
        ? `${event.byYou ? 'you' : 'itself'} ${event.before}`
        : event.kind === 'window'
          ? `of ${event.tokens}`
          : event.kind,
  )

test('shortened by itself in the middle of a turn: before is what it says, after is the next message, and the turn goes on', () => {
  for (const make of [
    () => createClaudeParser('/work'),
    () => createLongClaudeParser('/work', { record: () => undefined, result: () => undefined }),
  ]) {
    const parser = make()
    const told = brief(read(parser, lines('by-itself')))
    expect(told.filter((one) => typeof one === 'string')).toEqual([
      ...['itself 67221', 'summary', 'itself 77166', 'summary', 'itself 77160', 'summary'],
      'of 1000000',
    ])
    // The record's own "post_tokens" (8,067) is not what the program holds afterwards.
    expect(told[told.indexOf('summary') + 1]).toBeGreaterThan(17_000)
    expect(parser.lossReason?.()).toBeNull()
  }
})

test('/compact as a start of its own: shortened by you, with the summary; a short chat says why not', () => {
  expect(brief(read(createClaudeParser('/work'), lines('compact')))).toEqual([
    ...['you 7441', 'summary', 'of 1000000'],
  ])
  expect(read(createClaudeParser('/work'), lines('too-short'))).toEqual([
    { kind: 'not_shortened', said: 'Not enough messages to compact.' },
  ])
})

test('messages of sub-agents and of the program itself say nothing of the size', () => {
  const said = (over: object) =>
    JSON.stringify({
      type: 'assistant',
      message: {
        ...{ model: 'opus', content: [{ type: 'text', text: 'Hello' }] },
        usage: { input_tokens: 2, cache_read_input_tokens: 90, output_tokens: 8 },
      },
      parent_tool_use_id: null,
      ...over,
    })
  const parser = createClaudeParser('/work')
  expect(brief(read(parser, [said({}), said({ parent_tool_use_id: 'toolu_1' })]))).toEqual([100])
  expect(read(createClaudeParser('/work'), lines('size-after'))).toEqual([
    { kind: 'window', tokens: 1_000_000 },
  ])
})

test('the window is that of the model the chat is on, not of its sub-agents', () => {
  const result = (modelUsage: object) => JSON.stringify({ type: 'result', modelUsage })
  const own = (name: string, over: object, model = 'opus') =>
    read(createClaudeParser('/work'), [
      JSON.stringify({
        type: 'assistant',
        message: { model, content: [], usage: { input_tokens: 5, output_tokens: 1 } },
      }),
      result({ small: { contextWindow: 200_000 }, [name]: { contextWindow: 1_000_000, ...over } }),
    ]).slice(1)
  const big = [{ kind: 'window', tokens: 1_000_000 }]
  expect(own('opus', {})).toEqual(big)
  expect(own('opus[1m]', {})).toEqual(big)
  expect(own('alias', { canonicalModel: 'opus' })).toEqual(big)
  // Two, and neither is it: not known is better than the wrong one.
  expect(own('other', {})).toEqual([])
})

test('the summary is kept without the program’s own notes, and the size is read from /context', () => {
  const [kept] = read(createClaudeParser('/work'), lines('compact')).filter(
    (event) => event.kind === 'summary',
  )
  expect(kept).toMatchObject({ text: expect.stringMatching(/^1\. Primary Request/) as string })
  expect(JSON.stringify(kept)).not.toMatch(/system-reminder|transcript|\.jsonl|being continued/)
  expect(summaryWords('Only words')).toBe('Only words')
  expect(
    ['**Tokens:** 8.9k / 100k (9%)', '**Tokens:** 1.2M / 2M', '**Tokens:** 648 / 100k'].map(
      sizeSaid,
    ),
  ).toEqual([...[8_900, 1_200_000, 648]])
  expect(sizeSaid('Tokens: many')).toBeNull()
})

test('Score hands the program the point itself, in chats and long work, and never to a worker', () => {
  const args = (over: object) =>
    claudeDriver.buildArgs({
      ...{ workspace: '/work', permission: 'read-only', model: null, sessionId: null },
      ...{ settingsPath: null, denyPaths: [], denyFiles: [], ...over },
    })
  for (const over of [{}, { long: { asks: false } }]) {
    const made = args(over)
    expect(made[made.indexOf('--autocompact') + 1]).toBe('400000')
  }
  expect(args({ worker: true })).not.toContain('--autocompact')
})
